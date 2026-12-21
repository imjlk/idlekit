import { defineCommand, option } from "../runtime/command";
import {
  assertHorizonReached,
  constraintsWithAnchor,
  evaluateSkuCatalog,
  parseSkuCatalogV1,
  runScenario,
  validateScenarioV1,
  type CompiledScenario,
  type ScenarioV1,
  type SkuCatalogHorizonReport,
  type SkuCatalogReport,
} from "@idlekit/core";
import { resolve } from "path";
import { z } from "zod";
import { seedOption } from "./_shared/seed";
import { resolveFastMode } from "../lib/fastMode";
import { loadRegistriesFromFlags, pluginOptions } from "./_shared/plugin";
import { cliError, scenarioInvalidError, usageError } from "../errors";
import { buildOutputMeta, deriveDeterministicRunId, hashContent } from "../io/outputMeta";
import { writeCommandReplayArtifact } from "../io/replayPolicy";
import { prepareResolvedRun } from "../lib/runConfiguration";
import { readScenarioFile } from "../io/readScenario";
import { readTextFile } from "../runtime/bun";
import { ltvCsvRows, renderLtvMarkdown } from "../io/renderLtv";
import { writeOutput } from "../io/writeOutput";
import {
  deriveMonetizationConfig,
  estimateLtvDistribution,
  estimateLtvPerUser,
  progressionFactor,
} from "../lib/ltvModel";

const strategySchema = z.string().min(1).optional();

/** Fold a finite run seed to the uint32 the sampler reads; a nonfinite seed is left for the estimator to reject. */
function uint32Seed(seed: number): number {
  return Number.isFinite(seed) ? seed >>> 0 : seed;
}

type HorizonPoint = Readonly<{
  label: string;
  seconds: number;
}>;

function parseHorizonToken(raw: string): HorizonPoint {
  const token = raw.trim().toLowerCase();
  if (!token) throw cliError("CLI_USAGE", "horizon token cannot be empty");

  const unitMatch = token.match(/^(\d+(?:\.\d+)?)(s|m|h|d)$/i);
  if (unitMatch) {
    const value = Number(unitMatch[1] ?? "");
    const unit = (unitMatch[2] ?? "").toLowerCase();
    if (!Number.isFinite(value) || value <= 0) {
      throw cliError("CLI_USAGE", `invalid horizon token: ${raw}`);
    }
    const seconds =
      unit === "s"
        ? value
        : unit === "m"
          ? value * 60
          : unit === "h"
            ? value * 3600
            : value * 86400;
    return { label: token, seconds };
  }

  const numeric = Number(token);
  if (Number.isFinite(numeric) && numeric > 0) {
    return { label: `${numeric}s`, seconds: numeric };
  }

  throw cliError("CLI_USAGE", `invalid horizon token: ${raw} (expected e.g. 30m,2h,24h,7d)`);
}

export function parseHorizons(raw: string): HorizonPoint[] {
  const tokens = raw
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  if (tokens.length === 0) {
    throw cliError("CLI_USAGE", "at least one horizon is required");
  }

  const map = new Map<number, HorizonPoint>();
  for (const token of tokens) {
    const p = parseHorizonToken(token);
    if (!map.has(p.seconds)) map.set(p.seconds, p);
  }
  return Array.from(map.values()).sort((a, b) => a.seconds - b.seconds);
}

/** The `--horizons` default of ltv and evaluate. The option keeps the literal for the generated CLI metadata. */
export const DEFAULT_LTV_HORIZONS = "30m,2h,24h,7d,30d,90d";

/** The uncertainty draws an ltv run uses: a --draws flag turns bands on, otherwise the scenario decides. */
export function ltvUncertaintyDraws(scenario: ScenarioV1, draws?: number): number | null {
  const uncertainty = deriveMonetizationConfig(scenario).uncertainty;
  return uncertainty.enabled || draws !== undefined ? (draws ?? uncertainty.draws) : null;
}

/** Inputs of an ltv stage: the parsed horizons and the draws that run. */
export function ltvStageInputs(scenario: ScenarioV1, horizons: string, draws?: number) {
  return { horizons: parseHorizons(horizons), draws: ltvUncertaintyDraws(scenario, draws) };
}

function getSummaryBySeconds<T extends { seconds: number }>(rows: T[], seconds: number): T | undefined {
  return rows.find((r) => r.seconds === seconds);
}

export type StatsCounts = {
  moneyApplied: number;
  moneyDropped: number;
  moneyQueued: number;
  moneyFlushed: number;
  moneyBlocked: number;
  actionsApplied: number;
  actionsSkippedCannot: number;
  actionsSkippedFunds: number;
  actionsSkippedInvalid: number;
  actionsSkippedCooldown: number;
};

export function emptyCounts(): StatsCounts {
  return {
    moneyApplied: 0,
    moneyDropped: 0,
    moneyQueued: 0,
    moneyFlushed: 0,
    moneyBlocked: 0,
    actionsApplied: 0,
    actionsSkippedCannot: 0,
    actionsSkippedFunds: 0,
    actionsSkippedInvalid: 0,
    actionsSkippedCooldown: 0,
  };
}

export function mergeCounts(base: StatsCounts, runStats: any): StatsCounts {
  if (!runStats) return base;
  return {
    moneyApplied: base.moneyApplied + Number(runStats.money?.applied ?? 0),
    moneyDropped: base.moneyDropped + Number(runStats.money?.dropped ?? 0),
    moneyQueued: base.moneyQueued + Number(runStats.money?.queued ?? 0),
    moneyFlushed: base.moneyFlushed + Number(runStats.money?.flushed ?? 0),
    moneyBlocked: base.moneyBlocked + Number(runStats.money?.blocked ?? 0),
    actionsApplied: base.actionsApplied + Number(runStats.actions?.applied ?? 0),
    actionsSkippedCannot: base.actionsSkippedCannot + Number(runStats.actions?.skippedCannotApply ?? 0),
    actionsSkippedFunds: base.actionsSkippedFunds + Number(runStats.actions?.skippedInsufficientFunds ?? 0),
    actionsSkippedInvalid: base.actionsSkippedInvalid + Number(runStats.actions?.skippedInvalidQuote ?? 0),
    actionsSkippedCooldown: base.actionsSkippedCooldown + Number(runStats.actions?.skippedCooldown ?? 0),
  };
}

export function buildGuardrailKpi(args: {
  counts: StatsCounts;
  actionCounts: Record<string, number>;
  firstUpgradeSec: number | null;
  growthLog10PerDay: number;
}): Readonly<{
  timeToFirstUpgradeSec: number | null;
  stallRatio: number;
  droppedRate: number;
  actionMix: Record<string, number>;
  growthLog10PerDay: number;
}> {
  const c = args.counts;
  // Cooldown skips are counted but stay out of the denominator: a strategy that
  // retries a prestige every tick would otherwise dilute a real funds stall, and
  // stallRatio baselines from before the counter existed would shift.
  const totalActionAttempts =
    c.actionsApplied + c.actionsSkippedCannot + c.actionsSkippedFunds + c.actionsSkippedInvalid;
  const stallRatio = totalActionAttempts > 0 ? c.actionsSkippedFunds / totalActionAttempts : 0;
  const totalMoneyEvents = c.moneyApplied + c.moneyDropped + c.moneyQueued;
  const droppedRate = totalMoneyEvents > 0 ? c.moneyDropped / totalMoneyEvents : 0;

  const totalApplied = Math.max(
    1,
    Object.values(args.actionCounts).reduce((a, b) => a + b, 0),
  );
  const actionMix: Record<string, number> = {};
  for (const [k, v] of Object.entries(args.actionCounts)) {
    actionMix[k] = v / totalApplied;
  }

  return {
    timeToFirstUpgradeSec: args.firstUpgradeSec,
    stallRatio,
    droppedRate,
    actionMix,
    growthLog10PerDay: args.growthLog10PerDay,
  };
}

export type LtvRow = Readonly<{
  sku?: SkuCatalogHorizonReport;
  horizon: string;
  seconds: number;
  segmentSec: number;
  endMoney: string;
  endNetWorth: string;
  deltaNetWorth: string;
  netWorthPerHour: string;
  deltaPerDay: string;
  economyValueProxy?: string;
  monetization: {
    cumulativeGrossRevenuePerUser: number;
    cumulativeNetRevenuePerUser: number;
    cumulativeLtvPerUser: number;
    cumulativeLtvQuantiles?: Record<string, number>;
  };
  guardrails: {
    timeToFirstUpgradeSec: number | null;
    stallRatio: number;
    droppedRate: number;
    actionMix: Record<string, number>;
    growthLog10PerDay: number;
  };
}>;

/**
 * Monetization inputs that drive the LTV number directly. When the scenario omits
 * one, `deriveMonetizationConfig` fills a built-in placeholder (for example
 * D1 retention 0.42, ARPPU 0.7/day), so the output would look like a real
 * estimate while it is not based on the game's data.
 */
const VALUE_BEARING_ASSUMPTIONS = [
  ["retention", "d1"],
  ["retention", "d7"],
  ["retention", "d30"],
  ["retention", "d90"],
  ["retention", "longTailDailyDecay"],
  ["revenue", "payerConversion"],
  ["revenue", "arppuDaily"],
  ["revenue", "adArpDau"],
] as const;

export type LtvAssumptionReport = Readonly<{
  /** `monetization.<group>.<key>` paths that used a built-in default. */
  defaulted: readonly string[];
  /** Human-readable warning, or null when every value-bearing input was authored. */
  warning: string | null;
}>;

export function reportLtvAssumptions(scenario: ScenarioV1): LtvAssumptionReport {
  const m = scenario.monetization as unknown as Record<string, Record<string, unknown> | undefined> | undefined;
  const defaulted = VALUE_BEARING_ASSUMPTIONS
    .filter(([group, key]) => m?.[group]?.[key] === undefined)
    .map(([group, key]) => `monetization.${group}.${key}`);
  const warning = defaulted.length === 0
    ? null
    : `LTV uses built-in placeholder assumptions for ${defaulted.join(", ")}. `
      + "These are not derived from your game; set them in scenario.monetization before treating LTV values as estimates.";
  return { defaulted, warning };
}

export type LtvAnalysisResult = Readonly<{
  monetization: {
    config: ReturnType<typeof deriveMonetizationConfig>;
    assumptions: LtvAssumptionReport;
    uncertainty: {
      enabled: boolean;
      draws: number;
      quantiles: readonly number[];
    };
  };
  horizons: readonly LtvRow[];
  summary: {
    at30m?: LtvRow;
    at2h?: LtvRow;
    at24h?: LtvRow;
    at7d?: LtvRow;
    at30d?: LtvRow;
    at90d?: LtvRow;
  };
  insights: {
    summary: string;
    trend7to90: string;
  };
  run: {
    id: string;
    seed: number;
    stepSec: number;
    fast: boolean;
    strategyId: string | null;
  };
}>;

export function runLtvAnalysis(args: {
  scenario: ScenarioV1;
  /** Digest of the ltv stage. The default run id reads it, not the scenario path. */
  effectiveRunHash: string;
  compiled: CompiledScenario<number, string, Record<string, unknown>>;
  strategy: CompiledScenario<number, string, Record<string, unknown>>["strategy"];
  horizonsRaw: string;
  step?: number;
  fast?: boolean;
  seed: number;
  draws?: number;
  valuePerWorth?: number;
  runId?: string;
}): LtvAnalysisResult {
  const horizons = parseHorizons(args.horizonsRaw);
  const stepSec = args.step ?? args.compiled.run.stepSec;
  const runFast = resolveFastMode(args.fast, args.compiled.run.fast);
  const monetizationConfig = deriveMonetizationConfig(args.scenario);
  const uncertainEnabled = monetizationConfig.uncertainty.enabled || args.draws !== undefined;
  const draws = args.draws ?? monetizationConfig.uncertainty.draws;

  let state = args.compiled.initial;
  let previousTargetSec = 0;
  let previousWorth = args.compiled.model.netWorth?.(args.compiled.ctx, args.compiled.initial) ?? args.compiled.initial.wallet.money;
  const startWorthLog10 = args.compiled.ctx.E.absLog10(previousWorth.amount);

  const actionCounts: Record<string, number> = {};
  let firstUpgradeSec: number | null = null;
  let counts = emptyCounts();

  const rows: LtvRow[] = [];
  let lastResetT: number | undefined;
  const onPrestigeReset = (t: number) => {
    lastResetT = t;
    args.compiled.run.onPrestigeReset?.(t);
  };

  for (const h of horizons) {
    const segmentSec = h.seconds - previousTargetSec;
    if (segmentSec <= 0) continue;

    const run = runScenario({
      ...args.compiled,
      // Each segment starts from the last committed reset of an earlier segment.
      ...(lastResetT !== undefined ? { constraints: constraintsWithAnchor(args.compiled.constraints, lastResetT) } : {}),
      initial: state,
      strategy: args.strategy,
      ctx: {
        ...args.compiled.ctx,
        seed: args.seed,
        stepSec,
      },
      run: {
        ...args.compiled.run,
        stepSec,
        durationSec: segmentSec,
        until: undefined,
        trace: {
          everySteps: Number.MAX_SAFE_INTEGER,
          keepActionsLog: true,
        },
        eventLog: {
          enabled: false,
          maxEvents: 0,
        },
        fast: runFast,
        onPrestigeReset,
      },
    });

    // A segment cut by maxSteps did not reach its horizon, so its row would be mislabeled.
    assertHorizonReached(run, `ltv ${h.label}`);
    state = run.end;
    counts = mergeCounts(counts, run.stats);

    for (const log of run.actionsLog ?? []) {
      actionCounts[log.actionId] = (actionCounts[log.actionId] ?? 0) + 1;
      if (firstUpgradeSec === null && /upgrade/i.test(log.actionId)) {
        // The action clock counts tick seconds, including earlier horizon segments.
        firstUpgradeSec = previousTargetSec + (log.elapsedSec ?? log.t - run.start.t);
      }
    }

    const worth = args.compiled.model.netWorth?.(args.compiled.ctx, state) ?? state.wallet.money;
    const endWorthLog10 = args.compiled.ctx.E.absLog10(worth.amount);
    const progression = progressionFactor(startWorthLog10, endWorthLog10, monetizationConfig.revenue.progressionLogSpan);
    const horizonDays = h.seconds / 86400;
    const point = estimateLtvPerUser({
      config: monetizationConfig,
      horizonDays,
      progression,
    });
    const distribution =
      uncertainEnabled && draws > 1
        ? estimateLtvDistribution({
            config: monetizationConfig,
            horizonDays,
            progression,
            draws,
            quantiles: monetizationConfig.uncertainty.quantiles,
            // The sampler has always read its seed as uint32; wrap here, since the
            // public estimator rejects seeds outside that range instead of folding them.
            seed: uint32Seed((args.seed ?? monetizationConfig.uncertainty.seed ?? 1) + h.seconds),
          })
        : undefined;

    const E = args.compiled.ctx.E;
    const deltaWorth = E.sub(worth.amount, previousWorth.amount);
    const perHour = E.mul(E.div(worth.amount, Math.max(1, h.seconds)), 3600);
    const deltaPerDay = E.mul(E.div(deltaWorth, Math.max(1, segmentSec)), 86400);
    const growthLog10PerDay = (() => {
      const prevLog = E.absLog10(previousWorth.amount);
      const nextLog = E.absLog10(worth.amount);
      const days = Math.max(segmentSec / 86400, 1e-12);
      return (nextLog - prevLog) / days;
    })();
    const economyValueProxy =
      args.valuePerWorth !== undefined
        ? E.toString(E.mul(worth.amount, args.valuePerWorth))
        : undefined;

    rows.push({
      horizon: h.label,
      seconds: h.seconds,
      segmentSec,
      endMoney: E.toString(state.wallet.money.amount),
      endNetWorth: E.toString(worth.amount),
      deltaNetWorth: E.toString(deltaWorth),
      netWorthPerHour: E.toString(perHour),
      deltaPerDay: E.toString(deltaPerDay),
      economyValueProxy,
      monetization: {
        cumulativeGrossRevenuePerUser: distribution?.mean.cumulativeGrossRevenuePerUser ?? point.cumulativeGrossRevenuePerUser,
        cumulativeNetRevenuePerUser: distribution?.mean.cumulativeNetRevenuePerUser ?? point.cumulativeNetRevenuePerUser,
        cumulativeLtvPerUser: distribution?.mean.cumulativeLtvPerUser ?? point.cumulativeLtvPerUser,
        cumulativeLtvQuantiles: distribution?.quantiles,
      },
      guardrails: buildGuardrailKpi({
        counts,
        actionCounts,
        firstUpgradeSec,
        growthLog10PerDay,
      }),
    });

    previousWorth = worth;
    previousTargetSec = h.seconds;
  }

  const summary = {
    at30m: getSummaryBySeconds(rows, 1800),
    at2h: getSummaryBySeconds(rows, 7200),
    at24h: getSummaryBySeconds(rows, 86400),
    at7d: getSummaryBySeconds(rows, 604800),
    at30d: getSummaryBySeconds(rows, 2592000),
    at90d: getSummaryBySeconds(rows, 7776000),
  };

  const runId =
    args.runId ??
    deriveDeterministicRunId({
      command: "ltv",
      seed: args.seed,
      scope: { effectiveRunHash: args.effectiveRunHash },
    });

  const trend7to90 = (() => {
    const at7d = summary.at7d;
    const at90d = summary.at90d;
    if (!at7d || !at90d) return "insufficient_horizon_data";
    const n7 = Number(at7d.monetization.cumulativeLtvPerUser);
    const n90 = Number(at90d.monetization.cumulativeLtvPerUser);
    if (!Number.isFinite(n7) || !Number.isFinite(n90)) return "insufficient_horizon_data";
    if (n90 > n7 * 1.2) return "long_tail_growth";
    if (n90 < n7 * 1.02) return "late_game_flattening";
    return "steady_growth";
  })();

  return {
    monetization: {
      config: monetizationConfig,
      assumptions: reportLtvAssumptions(args.scenario),
      uncertainty: {
        enabled: uncertainEnabled,
        draws: uncertainEnabled ? draws : 0,
        quantiles: monetizationConfig.uncertainty.quantiles,
      },
    },
    horizons: rows,
    summary,
    insights: {
      summary: `LTV trajectory classification: ${trend7to90}`,
      trend7to90,
    },
    run: {
      id: runId,
      seed: args.seed,
      stepSec,
      fast: !!runFast?.enabled,
      strategyId: args.strategy?.id ?? null,
    },
  };
}

async function loadSkuCatalog(path: string) {
  const file = resolve(path);
  const text = await readTextFile(file).catch((error) => {
    throw cliError("CLI_USAGE", `Failed to read --sku-catalog file ${file}: ${error instanceof Error ? error.message : String(error)}`);
  });
  try {
    const catalog = parseSkuCatalogV1(JSON.parse(text));
    return { catalog, contentHash: hashContent(catalog) };
  } catch (error) {
    throw cliError("CLI_USAGE", `Invalid --sku-catalog file ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export default defineCommand({
  name: "ltv",
  description: "Compute long-horizon LTV snapshots (30m..90d) and uncertainty bands",
  options: {
    ...pluginOptions(),
    horizons: option(z.string().default("30m,2h,24h,7d,30d,90d"), {
      description: "Comma-separated duration tokens (s|m|h|d)",
    }),
    step: option(z.coerce.number().positive().optional(), {
      description: "Override stepSec for long-horizon runs",
    }),
    strategy: option(strategySchema, {
      description: "Registered strategy id. Builtins remain greedy, planner, and scripted.",
    }),
    engine: option(z.string().min(1).optional(), {
      description: "Execution engine. Default number. scenario.engine is metadata. breakInfinity is explicit. breakEternity is unsupported.",
    }),
    fast: option(z.coerce.boolean().optional(), {
      description: "Override fast mode for long horizons (omitted: scenario setting)",
    }),
    seed: seedOption("Deterministic seed passed to ctx.seed"),
    "value-per-worth": option(z.coerce.number().nonnegative().optional(), {
      description: "Optional conversion factor from netWorth to business value",
    }),
    draws: option(z.coerce.number().int().positive().optional(), {
      description: "Monte Carlo draws override (uses scenario.monetization.uncertainty.draws by default)",
    }),
    "sku-catalog": option(z.string().optional(), {
      description: "Optional bottom-up SKU catalog & gacha pity JSON file for payer ARPPU analysis",
    }),
    "run-id": option(z.string().optional(), {
      description: "Optional run identifier used in output metadata",
    }),
    "artifact-out": option(z.string().optional(), { description: "Write replay artifact JSON to path" }),
    out: option(z.string().optional(), { description: "Output path" }),
    format: option(z.enum(["json", "md", "csv"]).default("json"), { description: "Output format" }),
  },
  async handler({ flags, positional }) {
    const scenarioPath = positional[0];
    if (!scenarioPath) {
      throw usageError("Usage: idk ltv <scenario> [--horizons 30m,2h,24h,7d,30d,90d]");
    }

    const input = await readScenarioFile(scenarioPath);
    const loaded = await loadRegistriesFromFlags(flags);
    const valid = validateScenarioV1(input, loaded.modelRegistry);
    if (!valid.ok || !valid.scenario) {
      throw scenarioInvalidError(valid.issues);
    }

    const unseeded = prepareResolvedRun({
      scenario: valid.scenario,
      modelRegistry: loaded.modelRegistry,
      strategyRegistry: loaded.strategyRegistry,
      pluginDigest: loaded.pluginDigest,
      engineRequest: flags.engine,
      strategyOverride: flags.strategy,
      stepSec: flags.step,
      fast: flags.fast,
    });
    const stageInputs = ltvStageInputs(valid.scenario, flags.horizons, flags.draws);
    const seed =
      flags.seed ??
      unseeded.defaultSeed(
        // The seed input of a run without flags.
        {
          command: "ltv",
          scenario: valid.scenario,
          options: {
            horizons: DEFAULT_LTV_HORIZONS,
            step: valid.scenario.clock.stepSec,
            strategy: undefined,
            fast: false,
            draws: undefined,
            valuePerWorth: undefined,
          },
        },
        [{ stage: "ltv", inputs: stageInputs, defaults: ltvStageInputs(valid.scenario, DEFAULT_LTV_HORIZONS) }],
      );
    const prepared = unseeded.withSeed(seed);
    // Price changes identify a different report while keeping the simulation draws paired.
    const skuInput = flags["sku-catalog"] ? await loadSkuCatalog(flags["sku-catalog"]) : undefined;
    const opened = prepared.open("ltv", `ltv:${seed}`, stageInputs, {
      valuePerWorth: flags["value-per-worth"] ?? null,
      ...(skuInput ? { skuCatalogHash: skuInput.contentHash } : {}),
    });
    const analysis = runLtvAnalysis({
      scenario: valid.scenario,
      effectiveRunHash: opened.hash,
      compiled: opened.scenario,
      strategy: opened.scenario.strategy,
      horizonsRaw: flags.horizons,
      step: flags.step,
      fast: flags.fast,
      seed,
      draws: flags.draws,
      valuePerWorth: flags["value-per-worth"],
      runId: flags["run-id"],
    });
    if (analysis.monetization.assumptions.warning) {
      // stderr keeps JSON/CSV stdout machine-readable.
      console.warn(`[warning] ${analysis.monetization.assumptions.warning}`);
    }
    const outputMeta = buildOutputMeta({
      command: "ltv",
      runId: analysis.run.id,
      scenarioPath,
      scenario: valid.scenario,
      seed,
      pluginDigest: loaded.pluginDigest,
      effectiveRunHash: opened.hash,
      effectiveEngine: prepared.engine.effectiveId,
      stageScope: { ltv: opened.plan.stage.applies },
    });
    let skuCatalog: (SkuCatalogReport & { contentHash: string }) | undefined;
    let horizons = analysis.horizons;
    if (skuInput) {
      const { catalog, contentHash } = skuInput;
      try {
        // Parsed horizons are sorted. Pity costs are independent of time, so compute them only once.
        const longest = analysis.horizons.at(-1)!;
        const report = evaluateSkuCatalog(catalog, longest.seconds / 86400);
        skuCatalog = { ...report, contentHash };
        horizons = analysis.horizons.map((row) => {
          const horizonReport = row === longest
            ? report
            : evaluateSkuCatalog({ ...catalog, gacha: undefined }, row.seconds / 86400);
          return {
            ...row,
            sku: {
              currency: horizonReport.currency,
              horizonDays: horizonReport.horizonDays,
              blendedPayerArppu: horizonReport.blendedPayerArppu,
              segments: horizonReport.segments,
              skuMix: horizonReport.skuMix,
            },
          };
        });
      } catch (error) {
        throw cliError("CLI_USAGE", `Cannot evaluate --sku-catalog: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    const jsonOutput = {
      scenario: scenarioPath,
      run: analysis.run,
      monetization: analysis.monetization,
      horizons,
      summary: analysis.summary,
      insights: analysis.insights,
      ...(skuCatalog ? { skuCatalog } : {}),
    };
    const output = flags.format === "json"
      ? jsonOutput
      : flags.format === "md"
        ? renderLtvMarkdown({
            scenario: scenarioPath,
            unitCode: valid.scenario.unit.code,
            run: analysis.run,
            horizons,
            assumptionsWarning: analysis.monetization.assumptions.warning,
            cpi: analysis.monetization.config.acquisition.cpi,
            insight: analysis.insights.summary,
            ...(skuCatalog ? { skuCatalog } : {}),
          })
        : ltvCsvRows(horizons);

    if (flags["artifact-out"]) {
      const scenarioAbs = resolve(process.cwd(), scenarioPath);
      await writeCommandReplayArtifact({
        outPath: flags["artifact-out"],
        command: "ltv",
        positional: [scenarioAbs],
        flags,
        forcedFlags: {
          "run-id": analysis.run.id,
          seed,
          format: "json",
        },
        result: jsonOutput,
        meta: outputMeta,
      });
    }

    await writeOutput({
      format: flags.format,
      outPath: flags.out,
      data: output,
      meta: outputMeta,
    });
  },
});

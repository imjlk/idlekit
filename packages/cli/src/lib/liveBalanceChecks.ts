import { resolve } from "path";
import {
  evaluateBalanceChecks,
  parseBalanceCheckRequest,
  parseFailOn,
  runElapsedSec,
  runScenario,
  type BalanceCheckReportV1,
  type BalanceCheckRequestV1,
  type BalanceObservationV1,
  type FailOnToken,
  type ModelRegistry,
  type ScenarioV1,
  type StrategyRegistry,
} from "@idlekit/core";
import { usageError } from "../errors";
import { readJsonFile } from "../runtime/bun";
import {
  collectExperienceSnapshot,
  resolveExperienceSeries,
  resolveSessionPatternId,
  resolveSessionPatternSpec,
} from "./experience";
import { prepareResolvedRun } from "./runConfiguration";
import { ltvStageInputs, runLtvAnalysis } from "../commands/ltv";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Safely resolves a dot/bracket metric path (e.g. `simulate.endState.vars.sectorsCleared`
 * or `ltv.horizons[90d].monetization.cumulativeLtvPerUser`) to a finite number, or `null`.
 */
export function resolveMetricPath(root: unknown, path: string): number | null {
  if (!path || typeof path !== "string") return null;
  const tokens: string[] = [];
  const pattern = new RegExp("([^.[\\]]+)|\\[([^\\]]+)\\]", "g");
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(path)) !== null) {
    const raw = (match[1] ?? match[2] ?? "").trim();
    const unquoted =
      (raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))
        ? raw.slice(1, -1)
        : raw;
    if (!unquoted || FORBIDDEN_KEYS.has(unquoted)) return null;
    tokens.push(unquoted);
  }
  if (tokens.length === 0) return null;

  let cur: unknown = root;
  for (const token of tokens) {
    if (cur === null || cur === undefined || typeof cur !== "object") return null;
    if (Array.isArray(cur)) {
      if (/^\d+$/.test(token)) {
        cur = cur[Number(token)];
      } else {
        cur = cur.find(
          (item) =>
            item !== null &&
            typeof item === "object" &&
            ((item as Record<string, unknown>).horizon === token ||
              (item as Record<string, unknown>).id === token),
        );
      }
      continue;
    }
    const rec = cur as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(rec, token)) return null;
    cur = rec[token];
  }

  if (typeof cur === "number") return Number.isFinite(cur) ? cur : null;
  if (typeof cur === "string" && cur.trim().length > 0) {
    const n = Number(cur);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export type LiveMetricContext = Readonly<{
  scenarioVersion?: string;
  engineId?: string;
  seed?: string;
}>;

/**
 * Resolves any check with `method === "metric"` against live evaluation outputs, synthesizing
 * matching `BalanceObservationV1` entries while preserving all explicit observations.
 */
export function bindLiveBalanceObservations(
  request: BalanceCheckRequestV1,
  sources: Readonly<Record<string, unknown>>,
  context: LiveMetricContext = {},
): BalanceCheckRequestV1 {
  const bound: BalanceObservationV1[] = [...request.observations];
  for (const check of request.checks) {
    if (check.method !== "metric") continue;
    const alreadyProvided = request.observations.some(
      (obs) => obs.identity.metricId === check.metricId && obs.identity.method === check.method,
    );
    if (alreadyProvided) continue;

    const resolved = resolveMetricPath(sources, check.metricId);
    const identity = {
      metricId: check.metricId,
      definition: check.definition,
      method: check.method,
      scenarioVersion: check.scenarioVersion ?? context.scenarioVersion ?? "live",
      specVersion: check.specVersion ?? "live",
      engineId: check.engineId ?? context.engineId ?? "number",
      pluginVersion: check.pluginVersion ?? "none",
      seed: check.seed ?? context.seed ?? "0",
      unit: check.unit,
      algorithmVersion: check.algorithmVersion ?? "1",
    };

    bound.push(
      resolved !== null
        ? {
            identity,
            status: "measured",
            value: resolved,
            lower: resolved,
            upper: resolved,
          }
        : {
            identity,
            status: "missing",
            value: null,
            lower: null,
            upper: null,
          },
    );
  }
  return { ...request, observations: bound };
}

export async function loadBalanceCheckRequest(
  checksPath: string,
  failOnRaw: string,
): Promise<{ request: BalanceCheckRequestV1; failOn: readonly FailOnToken[] }> {
  const failOn = parseFailOn(failOnRaw);
  if (!failOn) {
    throw usageError("--fail-on must list error, warn, inconclusive, or unsupported");
  }
  const path = resolve(process.cwd(), checksPath);
  let raw: unknown;
  try {
    raw = await readJsonFile<unknown>(path);
  } catch (error) {
    throw usageError(
      `Invalid balance checks: cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const parsed = parseBalanceCheckRequest(raw);
  if (!parsed.ok) {
    throw usageError(`Invalid balance checks: ${parsed.issues.join("; ")}`);
  }
  return { request: parsed.request, failOn };
}

export function evaluateScenarioLiveBalanceChecks(args: {
  scenario: ScenarioV1;
  modelRegistry: ModelRegistry;
  strategyRegistry: StrategyRegistry;
  pluginDigest: Readonly<Record<string, string>>;
  engineRequest?: string;
  seed: number;
  request: BalanceCheckRequestV1;
  failOn: readonly FailOnToken[];
  horizons?: string;
}): BalanceCheckReportV1 {
  const prepared = prepareResolvedRun({
    scenario: args.scenario,
    modelRegistry: args.modelRegistry,
    strategyRegistry: args.strategyRegistry,
    pluginDigest: args.pluginDigest,
    engineRequest: args.engineRequest,
  }).withSeed(args.seed);

  const E = prepared.engine.engine as typeof prepared.definition.ctx.E;
  const simulateOpened = prepared.open("simulate", `checks:simulate:${args.seed}`, {
    durationSec: prepared.definition.run.durationSec,
    offlineSeconds: 0,
    resumeHash: null,
    eventLogEnabled: null,
    eventLogMax: null,
  });
  const simulateRun = runScenario(simulateOpened.scenario);
  const simulateNetWorth =
    simulateOpened.scenario.model.netWorth?.(simulateOpened.scenario.ctx, simulateRun.end) ??
    simulateRun.end.wallet.money;

  const metricIds = args.request.checks.filter((c) => c.method === "metric").map((c) => c.metricId);
  const needsExperience = metricIds.some((id) => id.startsWith("experience."));
  const needsLtv = metricIds.some((id) => id.startsWith("ltv."));

  let experienceSource: Record<string, unknown> | undefined;
  if (needsExperience) {
    const experienceOpened = prepared.open("experience", `checks:experience:${args.seed}`, { draws: 1 });
    const sessionPattern = resolveSessionPatternSpec({
      scenario: experienceOpened.scenario,
      sessionPatternId: resolveSessionPatternId(undefined),
    });
    const series = resolveExperienceSeries(experienceOpened.scenario);
    const { session, snapshot } = collectExperienceSnapshot({
      scenario: experienceOpened.scenario,
      sessionPattern,
      seed: args.seed,
      series,
    });
    experienceSource = {
      session,
      growth: snapshot.growth,
      milestones: snapshot.milestones,
      perceived: snapshot.perceived,
    };
  }

  let ltvSource: Record<string, unknown> | undefined;
  if (needsLtv) {
    const horizonsStr = args.horizons ?? "30m,2h,24h,7d,30d,90d";
    const ltvOpened = prepared.open("ltv", `checks:ltv:${args.seed}`, ltvStageInputs(args.scenario, horizonsStr));
    const ltv = runLtvAnalysis({
      scenario: args.scenario,
      effectiveRunHash: ltvOpened.hash,
      compiled: ltvOpened.scenario,
      strategy: ltvOpened.scenario.strategy,
      horizonsRaw: horizonsStr,
      seed: args.seed,
    });
    ltvSource = {
      summary: ltv.summary,
      horizons: ltv.horizons,
    };
  }

  const sources = {
    simulate: {
      startT: simulateRun.start.t,
      endT: simulateRun.end.t,
      durationSec: runElapsedSec(simulateRun),
      endMoney: E.toString(simulateRun.end.wallet.money.amount),
      endNetWorth: E.toString(simulateNetWorth.amount),
      stats: simulateRun.stats,
      prestige: {
        count: simulateRun.end.prestige.count,
        points: E.toString(simulateRun.end.prestige.points),
        multiplier: E.toString(simulateRun.end.prestige.multiplier),
      },
      endState: {
        t: simulateRun.end.t,
        wallet: { money: E.toString(simulateRun.end.wallet.money.amount) },
        prestige: {
          count: simulateRun.end.prestige.count,
          points: E.toString(simulateRun.end.prestige.points),
          multiplier: E.toString(simulateRun.end.prestige.multiplier),
        },
        vars: simulateRun.end.vars,
      },
    },
    ...(experienceSource ? { experience: experienceSource } : {}),
    ...(ltvSource ? { ltv: ltvSource } : {}),
  };

  const bound = bindLiveBalanceObservations(args.request, sources, {
    scenarioVersion: args.scenario.meta?.id,
    engineId: prepared.engine.effectiveId,
    seed: String(args.seed),
  });
  return evaluateBalanceChecks({ ...bound, failOn: args.failOn });
}

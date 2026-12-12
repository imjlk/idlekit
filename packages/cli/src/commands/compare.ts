import { defineCommand, option } from "../runtime/command";
import {
  type ProgressionChartData,
  compareScenarios,
  compileScenario,
  createRunFactory,
  parseMoney,
  runElapsedSec,
  runScenario,
  validateScenarioV1,
  type RunBindOptions,
  type ScenarioV1,
  type Engine,
} from "@idlekit/core";
import { resolve } from "path";
import { z } from "zod";
import { seedOption } from "./_shared/seed";
import { resolveFastMode } from "../lib/fastMode";
import { betterFromCmp, formatEtaLabel, toComparableEta } from "./_shared/compareEval";
import {
  aggregateSeedMetric,
  compareTrialSeeds,
  MAX_COMPARE_SEEDS,
  mergeSeedWarnings,
  type SeedWarning,
} from "../lib/compareSeeds";
import { loadRegistriesFromFlags, pluginOptions } from "./_shared/plugin";
import {
  collectExperienceSnapshot,
  comparableExperienceMetric,
  resolveExperienceDraws,
  resolveExperienceQuantiles,
  resolveExperienceSeries,
  resolveSessionPatternId,
  resolveSessionPatternSpec,
  summarizeComparableExperienceMetric,
} from "../lib/experience";
import { defaultRunSeed, pluginDigestValues, resolveEffectiveEngine, resolveStrategySelection } from "../lib/runConfiguration";
import { scenarioInvalidError, usageError } from "../errors";
import type { CompareWarning } from "../lib/decisionHints";
import { buildOutputMeta, deriveDeterministicRunId } from "../io/outputMeta";
import { writeCommandReplayArtifact } from "../io/replayPolicy";
import { readScenarioFile } from "../io/readScenario";
import { writeOutput } from "../io/writeOutput";
import { compareReportKpis, renderCompareMarkdown, renderScenarioSettings } from "../io/renderCompare";
import {
  chartMaxPoints,
  chartOptions,
  chartTrace,
  chartedRun,
  createChartData,
  progressionChart,
  writeChartArtifacts,
} from "../lib/charts";

const strategySchema = z.enum(["greedy", "planner", "scripted"]).optional();
const compareMetricSchema = z.enum([
  "endMoney",
  "endNetWorth",
  "etaToTargetWorth",
  "droppedRate",
  "timeToMilestone",
  "visibleChangesPerMinute",
  "maxNoRewardGapSec",
]);
const compareBundleSchema = z.enum(["economy", "design", "full"]).optional();

type CompareMetric = z.infer<typeof compareMetricSchema>;
type CompareBundle = NonNullable<z.infer<typeof compareBundleSchema>>;

function assertValidScenario(
  label: "A" | "B",
  valid: ReturnType<typeof validateScenarioV1>,
): NonNullable<ReturnType<typeof validateScenarioV1>["scenario"]> {
  if (!valid.ok || !valid.scenario) {
    throw scenarioInvalidError(valid.issues, label);
  }
  return valid.scenario;
}

function compileComparableScenario<N>(args: {
  scenario: ScenarioV1;
  E: Engine<N>;
  loaded: Awaited<ReturnType<typeof loadRegistriesFromFlags>>;
  flags: {
    strategy?: string;
    step?: number;
    duration?: number;
    fast?: boolean;
    seed?: number;
  };
}) {
  const selected = resolveStrategySelection({
    scenario: args.scenario,
    strategyRegistry: args.loaded.strategyRegistry,
    overrideId: args.flags.strategy,
  });
  // The binding builds the selected strategy for every run. An override never builds the replaced one.
  const { strategy: _replaced, ...withoutStrategy } = args.scenario;
  const compiled = compileScenario<N, string, Record<string, unknown>>({
    E: args.E,
    scenario: withoutStrategy,
    registry: args.loaded.modelRegistry,
    strategyRegistry: args.loaded.strategyRegistry,
    opts: { allowSuffixNotation: true },
  });

  const definition = {
    ...compiled,
    ctx: {
      ...compiled.ctx,
      seed: args.flags.seed ?? compiled.ctx.seed,
    },
    run: {
      ...compiled.run,
      eventLog: {
        enabled: false,
        maxEvents: 0,
      },
      stepSec: args.flags.step ?? compiled.run.stepSec,
      durationSec: args.flags.duration ?? compiled.run.durationSec,
      fast: resolveFastMode(args.flags.fast, compiled.run.fast),
    },
  };
  const registries = { models: args.loaded.modelRegistry, strategies: args.loaded.strategyRegistry };
  const isolation: RunBindOptions = {
    model: args.scenario.model,
    ...(selected.id !== undefined
      ? { strategy: { id: selected.id, params: selected.params, paramsMode: selected.paramsMode } }
      : {}),
  };
  const binding = createRunFactory(registries).bind(definition, isolation);
  return {
    registries,
    isolation,
    fresh: (trialId: string) => binding.fresh({ trialId, seed: definition.ctx.seed }).scenario,
  };
}

// The `--max-duration` default. The option keeps the literal for the generated CLI metadata.
const DEFAULT_MAX_DURATION = 86400;

type CompareFlags = Readonly<{
  strategy?: string;
  step?: number;
  duration?: number;
  fast?: boolean;
  metric?: CompareMetric;
  bundle?: CompareBundle;
  "target-worth"?: string;
  "max-duration": number;
  "milestone-key"?: string;
  "session-pattern"?: string;
  days?: number;
  draws?: number;
}>;

function isDesignMetric(metric: CompareMetric): metric is "timeToMilestone" | "visibleChangesPerMinute" | "maxNoRewardGapSec" {
  return metric === "timeToMilestone" || metric === "visibleChangesPerMinute" || metric === "maxNoRewardGapSec";
}

function compareMetrics(flags: CompareFlags): readonly CompareMetric[] {
  return flags.bundle ? bundleMetrics(flags.bundle) : [flags.metric ?? "endNetWorth"];
}

function compareMilestoneKey(flags: CompareFlags): string | undefined {
  return flags.bundle
    ? (flags["milestone-key"] ?? (compareMetrics(flags).includes("timeToMilestone") ? "progress.first-upgrade" : undefined))
    : flags["milestone-key"];
}

/**
 * What a compare runs for each scenario and what it measures. A flag counts only where it changes
 * the run: session flags only for a design metric, the milestone key only for timeToMilestone, and
 * max duration only with a target worth.
 */
function compareIdentity(args: {
  scenarios: Readonly<{ a: ScenarioV1; b: ScenarioV1 }>;
  flags: CompareFlags;
  loaded: Awaited<ReturnType<typeof loadRegistriesFromFlags>>;
  engineId?: string;
}): Record<string, unknown> {
  const { flags } = args;
  const metrics = compareMetrics(flags);
  const design = metrics.some(isDesignMetric);
  const side = (scenario: ScenarioV1) => {
    const strategy = (() => {
      try {
        const selected = resolveStrategySelection({
          scenario,
          strategyRegistry: args.loaded.strategyRegistry,
          overrideId: flags.strategy,
        });
        return { id: selected.id ?? null, params: selected.params ?? null };
      } catch {
        // A scenario strategy that does not resolve fails the run without an override.
        return { unresolved: scenario.strategy?.id ?? null };
      }
    })();
    return {
      scenario,
      strategy,
      stepSec: flags.step ?? scenario.clock.stepSec,
      durationSec: flags.duration ?? scenario.clock.durationSec ?? null,
      fast: flags.fast ?? scenario.sim?.fast === true,
      session: design
        ? {
            ...resolveSessionPatternSpec({
              scenario,
              sessionPatternId: resolveSessionPatternId(flags["session-pattern"]),
              days: flags.days,
            }),
            draws: resolveExperienceDraws(scenario, flags.draws),
          }
        : null,
    };
  };
  return {
    a: side(args.scenarios.a),
    b: side(args.scenarios.b),
    ...(args.engineId && args.engineId !== "number" ? { engineId: args.engineId } : {}),
    pluginDigests: pluginDigestValues(args.loaded.pluginDigest),
    metrics,
    bundle: flags.bundle ?? null,
    eta: flags["target-worth"] ? { targetWorth: flags["target-worth"], maxDuration: flags["max-duration"] } : null,
    milestoneKey: metrics.includes("timeToMilestone") ? (compareMilestoneKey(flags) ?? null) : null,
  };
}

function requireFiniteAmount<N>(E: Engine<N>, amount: N, label: string): N {
  if (!E.isFinite(amount)) throw new RangeError(`compare ${label} must be finite in the selected engine`);
  return amount;
}

function measureScenario<N>(args: {
  compiled: ReturnType<typeof compileComparableScenario<N>>;
  E: Engine<N>;
  targetWorth?: string;
  maxDuration: number;
  chartMaxPoints?: number;
}) {
  const requireFinite = (amount: N, label: string): N => requireFiniteAmount(args.E, amount, label);
  // The full-duration economy run is checked where its end values are compared, not here, so an ETA or design
  // metric that never reads them is not failed by a later overflow.
  const runInput = args.compiled.fresh("economy");
  // A chart traces the economy run at a bounded interval. The trace records states only.
  const charting = args.chartMaxPoints !== undefined
    ? chartTrace({
        durationSec: runInput.run.durationSec,
        maxSteps: runInput.run.maxSteps,
        stepSec: runInput.run.stepSec,
        maxPoints: args.chartMaxPoints,
        until: runInput.run.until,
      })
    : undefined;
  // Only a chart consumes the trace. A comparison can run thousands of economies.
  const run = runScenario({
    ...runInput,
    run: charting ? chartedRun(runInput.run, charting) : { ...runInput.run, trace: undefined },
  });
  const endWorth = runInput.model.netWorth?.(runInput.ctx, run.end) ?? run.end.wallet.money;
  const valued = runInput.model.netWorth;
  const progression: ProgressionChartData | undefined = charting && args.chartMaxPoints !== undefined
    ? progressionChart({
        E: args.E,
        states: charting.states(run),
        startT: run.start.t,
        unit: runInput.ctx.unit.code,
        primarySeries: valued ? "netWorth" : "money",
        netWorth: valued ? (state) => valued.call(runInput.model, runInput.ctx, state) : undefined,
        milestones: (run.observation?.milestones ?? []).map((m) => ({ key: m.key, t: m.firstSeenT - run.start.t, source: m.source })),
        droppedMilestones: run.observation?.droppedMilestones ?? 0,
        maxPoints: args.chartMaxPoints,
        traceEverySteps: charting.everySteps,
      })
    : undefined;

  let etaSeconds: number | undefined;
  let etaReached: boolean | undefined;
  if (args.targetWorth) {
    const etaInput = args.compiled.fresh("eta");
    const target = parseMoney(args.E, args.targetWorth, {
      unit: etaInput.ctx.unit,
      suffix: { kind: "alphaInfinite", minLen: 2 },
    }).amount;
    requireFinite(target, "ETA target");

    const reachedFn = (s: typeof run.end) => {
      requireFinite(s.wallet.money.amount, "ETA money");
      const worth = etaInput.model.netWorth?.(etaInput.ctx, s) ?? s.wallet.money;
      return args.E.cmp(requireFinite(worth.amount, "ETA net worth"), target) >= 0;
    };

    const etaRun = runScenario({
      ...etaInput,
      run: {
        ...etaInput.run,
        durationSec: args.maxDuration,
        trace: undefined,
        until: reachedFn,
      },
    });

    etaReached = reachedFn(etaRun.end);
    etaSeconds = etaReached ? runElapsedSec(etaRun) : Number.POSITIVE_INFINITY;
  }

  return {
    elapsedSec: runElapsedSec(run),
    progression,
    endMoney: run.end.wallet.money.amount,
    endNetWorth: endWorth.amount,
    droppedRate: run.stats?.money.droppedRate ?? 0,
    etaToTargetWorth: etaSeconds,
    etaReached,
  };
}

function measureDesignMetric<N>(args: {
  compiled: ReturnType<typeof compileComparableScenario<N>>;
  metric: "timeToMilestone" | "visibleChangesPerMinute" | "maxNoRewardGapSec";
  sessionPatternId?: string;
  days?: number;
  draws?: number;
  milestoneKey?: string;
}): Readonly<{
  value: number;
  sessions: ReturnType<typeof summarizeComparableExperienceMetric>["sessions"];
}> {
  const scenario = args.compiled.fresh(`design:${args.metric}`);
  const sessionPattern = resolveSessionPatternSpec({
    scenario,
    sessionPatternId: resolveSessionPatternId(args.sessionPatternId),
    days: args.days,
  });
  const series = resolveExperienceSeries(scenario);
  const draws = Math.max(1, Math.floor(args.draws ?? scenario.analysis?.experience?.draws ?? 1));
  const quantiles = resolveExperienceQuantiles(scenario);
  const fallback = sessionPattern.days * 86400 + 1;

  if (draws <= 1) {
    const deterministic = collectExperienceSnapshot({ scenario, sessionPattern, seed: scenario.ctx.seed, series });
    return {
      value:
        comparableExperienceMetric({
          snapshot: deterministic.snapshot,
          metric: args.metric,
          milestoneKey: args.milestoneKey,
          fallbackValue: fallback,
        }) ?? fallback,
      sessions: [deterministic.snapshot.session],
    };
  }

  const summary = summarizeComparableExperienceMetric({
    scenario: args.compiled.fresh(`design:${args.metric}:monte-carlo`),
    sessionPattern,
    metric: args.metric,
    milestoneKey: args.milestoneKey,
    draws,
    seed: scenario.ctx.seed ?? 1,
    quantiles,
    series,
    registries: args.compiled.registries,
    isolation: args.compiled.isolation,
  });

  return {
    value: summary.quantiles.q50 ?? summary.quantiles["q0.5"] ?? summary.mean,
    sessions: summary.sessions,
  };
}

function differentTimes(a: number, b: number): boolean {
  // Match the simulator's stop-check dust scale (timeBoundary.timeEpsilon).
  return Math.abs(a - b) > Math.max(1e-12, Math.abs(a) * 1e-12, Math.abs(b) * 1e-12);
}

function timeRange(values: readonly number[]): readonly [number, number] {
  return values.reduce<readonly [number, number]>(([min, max], value) => [Math.min(min, value), Math.max(max, value)], [Infinity, -Infinity]);
}

function timeSamplesDiffer(a: readonly number[], b: readonly number[]): boolean {
  if (a.length === b.length) return a.some((value, index) => differentTimes(value, b[index]!));
  const aRange = timeRange(a);
  const bRange = timeRange(b);
  return differentTimes(aRange[0], bRange[0]) || differentTimes(aRange[1], bRange[1]);
}

function describeTimes(values: readonly number[]): string {
  const [min, max] = timeRange(values);
  return differentTimes(min, max) ? `${min}s–${max}s` : `${min}s`;
}

function measuredDesignFields(
  metric: string,
  measured: ReturnType<typeof measureDesignMetric> | undefined,
): Readonly<{
  timeToMilestone?: number;
  visibleChangesPerMinute?: number;
  maxNoRewardGapSec?: number;
}> {
  if (!measured) return {};
  switch (metric) {
    case "timeToMilestone":
      return { timeToMilestone: measured.value };
    case "visibleChangesPerMinute":
      return { visibleChangesPerMinute: measured.value };
    case "maxNoRewardGapSec":
      return { maxNoRewardGapSec: measured.value };
    default:
      return {};
  }
}

function buildCompareInsights(args: {
  metric: CompareMetric;
  endNetWorthWinner: "a" | "b" | "tie";
  a: {
    endNetWorth: string;
    droppedRate: number;
    etaToTargetWorth?: string;
    timeToMilestone?: number;
    visibleChangesPerMinute?: number;
    maxNoRewardGapSec?: number;
  };
  b: {
    endNetWorth: string;
    droppedRate: number;
    etaToTargetWorth?: string;
    timeToMilestone?: number;
    visibleChangesPerMinute?: number;
    maxNoRewardGapSec?: number;
  };
  better: "a" | "b" | "tie" | "undetermined";
  /** Metrics measured under mismatched conditions. Their drivers are left out. */
  withheld: ReadonlySet<string>;
}): Readonly<{
  summary: string;
  improved: string[];
  regressed: string[];
  drivers: Array<{
    key:
      | "endNetWorth"
      | "droppedRate"
      | "etaToTargetWorth"
      | "timeToMilestone"
      | "visibleChangesPerMinute"
      | "maxNoRewardGapSec";
    winner: "a" | "b";
    summary: string;
  }>;
}> {
  const improved: string[] = [];
  const regressed: string[] = [];
  const drivers: Array<{
    key:
      | "endNetWorth"
      | "droppedRate"
      | "etaToTargetWorth"
      | "timeToMilestone"
      | "visibleChangesPerMinute"
      | "maxNoRewardGapSec";
    winner: "a" | "b";
    summary: string;
  }> = [];
  const betterLabel = args.better === "tie"
    ? "none"
    : args.better === "undetermined"
      ? "undetermined (measured under mismatched conditions; see `_meta.comparisonWarnings`)"
      : args.better.toUpperCase();
  const ranks = (key: string) => !args.withheld.has(key);

  if (args.endNetWorthWinner !== "tie" && ranks("endNetWorth")) {
    const winner = args.endNetWorthWinner;
    drivers.push({
      key: "endNetWorth",
      winner,
      summary: `${winner.toUpperCase()} finishes with higher measured net worth.`,
    });
  }

  const aDropped = args.a.droppedRate;
  const bDropped = args.b.droppedRate;
  if (aDropped !== bDropped && ranks("droppedRate")) {
    const improvedSide = aDropped < bDropped ? "A" : "B";
    const winner = improvedSide.toLowerCase() as "a" | "b";
    improved.push(`${improvedSide} has lower droppedRate (${Math.min(aDropped, bDropped).toFixed(4)})`);
    const regressedSide = improvedSide === "A" ? "B" : "A";
    regressed.push(`${regressedSide} has higher droppedRate (${Math.max(aDropped, bDropped).toFixed(4)})`);
    drivers.push({
      key: "droppedRate",
      winner,
      summary: `${improvedSide} wastes less income to dropped ticks.`,
    });
  }

  if (args.metric === "etaToTargetWorth" && ranks(args.metric) && args.a.etaToTargetWorth && args.b.etaToTargetWorth) {
    const aEta = Number(args.a.etaToTargetWorth.replace("*maxDuration", ""));
    const bEta = Number(args.b.etaToTargetWorth.replace("*maxDuration", ""));
    if (Number.isFinite(aEta) && Number.isFinite(bEta) && aEta !== bEta) {
      const faster = aEta < bEta ? "A" : "B";
      improved.push(`${faster} reaches target worth faster`);
      regressed.push(`${faster === "A" ? "B" : "A"} reaches target worth slower`);
      drivers.push({
        key: "etaToTargetWorth",
        winner: faster.toLowerCase() as "a" | "b",
        summary: `${faster} reaches the target worth sooner.`,
      });
    }
  }

  if (
    args.metric === "timeToMilestone" &&
    ranks(args.metric) &&
    args.a.timeToMilestone !== undefined &&
    args.b.timeToMilestone !== undefined &&
    args.a.timeToMilestone !== args.b.timeToMilestone
  ) {
    const faster = args.a.timeToMilestone < args.b.timeToMilestone ? "A" : "B";
    improved.push(`${faster} reaches the requested milestone sooner`);
    regressed.push(`${faster === "A" ? "B" : "A"} reaches the requested milestone later`);
    drivers.push({
      key: "timeToMilestone",
      winner: faster.toLowerCase() as "a" | "b",
      summary: `${faster} reaches the selected milestone sooner in measured progression.`,
    });
  }

  if (
    args.metric === "visibleChangesPerMinute" &&
    ranks(args.metric) &&
    args.a.visibleChangesPerMinute !== undefined &&
    args.b.visibleChangesPerMinute !== undefined &&
    args.a.visibleChangesPerMinute !== args.b.visibleChangesPerMinute
  ) {
    const moreVisible = args.a.visibleChangesPerMinute > args.b.visibleChangesPerMinute ? "A" : "B";
    improved.push(`${moreVisible} delivers more visible progression changes per active minute`);
    regressed.push(`${moreVisible === "A" ? "B" : "A"} changes the visible number less often`);
    drivers.push({
      key: "visibleChangesPerMinute",
      winner: moreVisible.toLowerCase() as "a" | "b",
      summary: `${moreVisible} changes the visible progression number more often during active play.`,
    });
  }

  if (
    args.metric === "maxNoRewardGapSec" &&
    ranks(args.metric) &&
    args.a.maxNoRewardGapSec !== undefined &&
    args.b.maxNoRewardGapSec !== undefined &&
    args.a.maxNoRewardGapSec !== args.b.maxNoRewardGapSec
  ) {
    const shorter = args.a.maxNoRewardGapSec < args.b.maxNoRewardGapSec ? "A" : "B";
    improved.push(`${shorter} keeps the longest no-reward gap shorter`);
    regressed.push(`${shorter === "A" ? "B" : "A"} leaves longer stretches without visible reward`);
    drivers.push({
      key: "maxNoRewardGapSec",
      winner: shorter.toLowerCase() as "a" | "b",
      summary: `${shorter} reduces the worst active-session wait between visible rewards.`,
    });
  }

  return {
    summary: `Measured comparison winner: ${betterLabel}`,
    improved,
    regressed,
    drivers,
  };
}

function bundleMetrics(bundle: CompareBundle): readonly CompareMetric[] {
  switch (bundle) {
    case "economy":
      return ["endMoney", "endNetWorth", "droppedRate"];
    case "design":
      return ["visibleChangesPerMinute", "maxNoRewardGapSec", "timeToMilestone"];
    case "full":
      return ["endMoney", "endNetWorth", "droppedRate", "visibleChangesPerMinute", "maxNoRewardGapSec", "timeToMilestone"];
  }
}

function compareDecisionForMetric<N>(args: {
  metric: CompareMetric;
  E: Engine<N>;
  ma: ReturnType<typeof measureScenario<N>>;
  mb: ReturnType<typeof measureScenario<N>>;
  da?: ReturnType<typeof measureDesignMetric>;
  db?: ReturnType<typeof measureDesignMetric>;
  maxDuration: number;
}): "a" | "b" | "tie" | undefined {
  switch (args.metric) {
    case "endMoney":
      return betterFromCmp(args.E.cmp(
        requireFiniteAmount(args.E, args.ma.endMoney, "end money"),
        requireFiniteAmount(args.E, args.mb.endMoney, "end money"),
      ));
    case "endNetWorth":
      return betterFromCmp(args.E.cmp(
        requireFiniteAmount(args.E, args.ma.endNetWorth, "end net worth"),
        requireFiniteAmount(args.E, args.mb.endNetWorth, "end net worth"),
      ));
    case "droppedRate":
      return betterFromCmp(
        args.ma.droppedRate < args.mb.droppedRate ? 1 : args.ma.droppedRate > args.mb.droppedRate ? -1 : 0,
      );
    case "etaToTargetWorth": {
      const aEta = toComparableEta(args.ma.etaToTargetWorth, args.maxDuration);
      const bEta = toComparableEta(args.mb.etaToTargetWorth, args.maxDuration);
      if (aEta === undefined || bEta === undefined) return undefined;
      return betterFromCmp(aEta < bEta ? 1 : aEta > bEta ? -1 : 0);
    }
    case "timeToMilestone":
    case "maxNoRewardGapSec":
      if (args.da?.value === undefined || args.db?.value === undefined) return undefined;
      return betterFromCmp(args.da.value < args.db.value ? 1 : args.da.value > args.db.value ? -1 : 0);
    case "visibleChangesPerMinute":
      if (args.da?.value === undefined || args.db?.value === undefined) return undefined;
      return betterFromCmp(args.da.value > args.db.value ? 1 : args.da.value < args.db.value ? -1 : 0);
  }
}

function buildSingleCompareOutput<N>(args: {
  metric: CompareMetric;
  E: Engine<N>;
  aScenario: ScenarioV1;
  bScenario: ScenarioV1;
  ma: ReturnType<typeof measureScenario<N>>;
  mb: ReturnType<typeof measureScenario<N>>;
  da?: ReturnType<typeof measureDesignMetric>;
  db?: ReturnType<typeof measureDesignMetric>;
  maxDuration: number;
  /** Metrics a comparison warning flagged. They are not ranked, and no insight names a winner for them. */
  withheld: ReadonlySet<string>;
}): Record<string, unknown> {
  const result = compareScenarios({
    a: args.aScenario,
    b: args.bScenario,
    metric: args.metric,
    measured: {
      a: {
        endMoney: args.E.absLog10(args.ma.endMoney),
        endNetWorth: args.E.absLog10(args.ma.endNetWorth),
        droppedRate: args.ma.droppedRate,
        etaToTargetWorth: toComparableEta(args.ma.etaToTargetWorth, args.maxDuration),
        ...measuredDesignFields(args.metric, args.da),
      },
      b: {
        endMoney: args.E.absLog10(args.mb.endMoney),
        endNetWorth: args.E.absLog10(args.mb.endNetWorth),
        droppedRate: args.mb.droppedRate,
        etaToTargetWorth: toComparableEta(args.mb.etaToTargetWorth, args.maxDuration),
        ...measuredDesignFields(args.metric, args.db),
      },
    },
    measuredDecision: (metric) =>
      compareDecisionForMetric({
        metric: metric as CompareMetric,
        E: args.E,
        ma: args.ma,
        mb: args.mb,
        da: args.da,
        db: args.db,
        maxDuration: args.maxDuration,
      }),
  });

  const withheld = args.withheld.has(args.metric);
  return {
    metric: args.metric,
    better: withheld ? "undetermined" : result.better,
    detail: withheld ? { ...(result.detail as Record<string, unknown>), measuredBetter: result.better } : result.detail,
    measured: {
      a: {
        endMoney: args.E.toString(args.ma.endMoney),
        endNetWorth: args.E.toString(args.ma.endNetWorth),
        droppedRate: args.ma.droppedRate,
        etaToTargetWorth:
          args.ma.etaToTargetWorth === undefined
            ? undefined
            : formatEtaLabel(args.ma.etaToTargetWorth, !!args.ma.etaReached),
        ...measuredDesignFields(args.metric, args.da),
      },
      b: {
        endMoney: args.E.toString(args.mb.endMoney),
        endNetWorth: args.E.toString(args.mb.endNetWorth),
        droppedRate: args.mb.droppedRate,
        etaToTargetWorth:
          args.mb.etaToTargetWorth === undefined
            ? undefined
            : formatEtaLabel(args.mb.etaToTargetWorth, !!args.mb.etaReached),
        ...measuredDesignFields(args.metric, args.db),
      },
    },
    insights: buildCompareInsights({
      metric: args.metric,
      // A net worth that left the engine's finite range ranks nothing, so it names no insight driver.
      endNetWorthWinner: args.E.isFinite(args.ma.endNetWorth) && args.E.isFinite(args.mb.endNetWorth)
        ? betterFromCmp(args.E.cmp(args.ma.endNetWorth, args.mb.endNetWorth))
        : "tie",
      better: withheld ? "undetermined" : result.better,
      withheld: args.withheld,
      a: {
        endNetWorth: args.E.toString(args.ma.endNetWorth),
        droppedRate: args.ma.droppedRate,
        etaToTargetWorth:
          args.ma.etaToTargetWorth === undefined
            ? undefined
            : formatEtaLabel(args.ma.etaToTargetWorth, !!args.ma.etaReached),
        ...measuredDesignFields(args.metric, args.da),
      },
      b: {
        endNetWorth: args.E.toString(args.mb.endNetWorth),
        droppedRate: args.mb.droppedRate,
        etaToTargetWorth:
          args.mb.etaToTargetWorth === undefined
            ? undefined
            : formatEtaLabel(args.mb.etaToTargetWorth, !!args.mb.etaReached),
        ...measuredDesignFields(args.metric, args.db),
      },
    }),
  };
}

export default defineCommand({
  name: "compare",
  description: "Compare two scenarios via measured simulation metrics",
  options: {
    ...pluginOptions(),
    engine: option(z.string().min(1).optional(), { description: "Numeric engine (default: number; explicit: breakInfinity)" }),
    duration: option(z.coerce.number().optional(), { description: "Override durationSec" }),
    step: option(z.coerce.number().optional(), { description: "Override stepSec" }),
    strategy: option(strategySchema, { description: "Override strategy id (greedy|planner|scripted)" }),
    fast: option(z.coerce.boolean().optional(), { description: "Override fast mode (omitted: scenario setting)" }),
    "target-worth": option(z.string().optional(), {
      description: "Required for etaToTargetWorth metric, optional otherwise",
    }),
    "milestone-key": option(z.string().optional(), {
      description: "Required for timeToMilestone metric; compared against milestone report keys",
    }),
    "session-pattern": option(
      z.enum(["always-on", "short-bursts", "twice-daily", "offline-heavy", "weekend-marathon"]).optional(),
      { description: "Session pattern for design metrics" },
    ),
    days: option(z.coerce.number().int().positive().optional(), {
      description: "Session-pattern day count for design metrics",
    }),
    draws: option(z.coerce.number().int().positive().optional(), {
      description: "Monte Carlo draw count for design metrics",
    }),
    "max-duration": option(z.coerce.number().default(86400), {
      description: "Max duration for etaToTargetWorth metric simulation",
    }),
    seed: seedOption("Deterministic seed passed to ctx.seed"),
    seeds: option(z.coerce.number().int().min(2).max(MAX_COMPARE_SEEDS).optional(), {
      description: "Run A and B on N paired seeds derived from --seed and rank each metric by a 95% exact win-share interval",
    }),
    "run-id": option(z.string().optional(), {
      description: "Optional run identifier used in output metadata",
    }),
    "artifact-out": option(z.string().optional(), { description: "Write replay artifact JSON to path" }),
    metric: option(compareMetricSchema.optional(), { description: "Comparison metric" }),
    bundle: option(compareBundleSchema, {
      description: "Run a predefined metric bundle (economy|design|full)",
    }),
    out: option(z.string().optional(), { description: "Output path" }),
    format: option(z.enum(["json", "md", "csv"]).default("json"), { description: "Output format" }),
    ...chartOptions(),
  },
  async handler({ flags, positional }) {
    const aPath = positional[0];
    const bPath = positional[1];
    const maxPoints = chartMaxPoints(flags);
    if (!aPath || !bPath) {
      throw usageError(
        "Usage: idk compare <A> <B> [--metric ...] [--plugin ...] [--target-worth <NumStr>]",
      );
    }

    const [aInput, bInput] = await Promise.all([readScenarioFile(aPath), readScenarioFile(bPath)]);
    const loaded = await loadRegistriesFromFlags(flags);

    const aScenario = assertValidScenario("A", validateScenarioV1(aInput, loaded.modelRegistry));
    const bScenario = assertValidScenario("B", validateScenarioV1(bInput, loaded.modelRegistry));

    if (flags.bundle && flags.metric) {
      throw usageError("Use either --metric or --bundle, not both.");
    }
    if (flags.seeds !== undefined && maxPoints !== undefined) {
      throw usageError("--seeds does not draw charts. Chart one trial with --seed <trial seed> from the --seeds output.");
    }

    const selectedMetric: CompareMetric | undefined = flags.bundle ? undefined : (flags.metric ?? "endNetWorth");
    const selectedMetrics = compareMetrics(flags);
    const effectiveMilestoneKey = compareMilestoneKey(flags);

    if (selectedMetrics.includes("etaToTargetWorth") && !flags["target-worth"]) {
      throw usageError("metric=etaToTargetWorth requires --target-worth <NumStr>");
    }
    if (!flags.bundle && selectedMetric === "timeToMilestone" && !effectiveMilestoneKey) {
      throw usageError("metric=timeToMilestone requires --milestone-key <key>");
    }

    const scenarios = { a: aScenario, b: bScenario };
    const settingsLines = flags.format === "md" ? renderScenarioSettings(aScenario, bScenario) : undefined;
    const engine = resolveEffectiveEngine({ requested: flags.engine });
    const identity = compareIdentity({ scenarios, flags, loaded, engineId: engine.effectiveId });
    const effectiveSeed =
      flags.seed ??
      defaultRunSeed({
        // The seed input of a run without flags.
        base: {
          command: "compare",
          scenarios,
          options: {
            metric: "endNetWorth",
            bundle: undefined,
            duration: undefined,
            step: undefined,
            strategy: undefined,
            fast: false,
            targetWorth: undefined,
            maxDuration: DEFAULT_MAX_DURATION,
            sessionPattern: undefined,
            days: undefined,
            draws: undefined,
            milestoneKey: undefined,
          },
        },
        runs: [{ identity, defaults: {
          ...compareIdentity({ scenarios, flags: { "max-duration": DEFAULT_MAX_DURATION }, loaded }),
          // The legacy Number identity omits this key. Supply its comparison default
          // without adding it to that identity or hashing an absent value.
          engineId: "number",
        } }],
      });

    const E = engine.engine;
    const seed = effectiveSeed;
    const seedCount = flags.seeds;

    /** One seeded measurement of A and B: the whole single-seed compare at `trialSeed`, before any output. */
    function measureTrial(trialSeed: number) {
      const trialFlags = { ...flags, seed: trialSeed };
      const aCompiled = compileComparableScenario({ scenario: aScenario, E, loaded, flags: trialFlags });
      const bCompiled = compileComparableScenario({ scenario: bScenario, E, loaded, flags: trialFlags });

      const ma = measureScenario({
        compiled: aCompiled,
        E,
        targetWorth: flags["target-worth"],
        maxDuration: flags["max-duration"],
        chartMaxPoints: maxPoints,
      });
      const mb = measureScenario({
        compiled: bCompiled,
        E,
        targetWorth: flags["target-worth"],
        maxDuration: flags["max-duration"],
        chartMaxPoints: maxPoints,
      });
      const designCache = new Map<
        CompareMetric,
        Readonly<{
          a: ReturnType<typeof measureDesignMetric>;
          b: ReturnType<typeof measureDesignMetric>;
        }>
      >();
      const getDesignPair = (metric: CompareMetric) => {
        if (
          metric !== "timeToMilestone" &&
          metric !== "visibleChangesPerMinute" &&
          metric !== "maxNoRewardGapSec"
        ) {
          return undefined;
        }
        const cached = designCache.get(metric);
        if (cached) return cached;
        const pair = {
          a: measureDesignMetric({
            compiled: aCompiled,
            metric,
            sessionPatternId: flags["session-pattern"],
            days: flags.days,
            draws: flags.draws,
            milestoneKey: effectiveMilestoneKey,
          }),
          b: measureDesignMetric({
            compiled: bCompiled,
            metric,
            sessionPatternId: flags["session-pattern"],
            days: flags.days,
            draws: flags.draws,
            milestoneKey: effectiveMilestoneKey,
          }),
        };
        designCache.set(metric, pair);
        return pair;
      };

      const warningsByMessage = new Map<string, { code: string; metrics: CompareMetric[] }>();
      function warn(code: string, metrics: readonly CompareMetric[], message: string): void {
        const warning = warningsByMessage.get(message);
        if (warning) warning.metrics.push(...metrics);
        else warningsByMessage.set(message, { code, metrics: [...metrics] });
      }
      const amountMetrics = selectedMetrics.filter((metric) => ["endMoney", "endNetWorth", "etaToTargetWorth"].includes(metric));
      if (amountMetrics.length && aScenario.unit.code !== bScenario.unit.code) {
        warn("currency-unit", amountMetrics, `Currency units differ (A: ${aScenario.unit.code}, B: ${bScenario.unit.code}). Compare monetary values in a common unit.`);
      }
      const economyMetrics = selectedMetrics.filter((metric) => ["endMoney", "endNetWorth", "droppedRate"].includes(metric));
      if (economyMetrics.length) {
        const aElapsed = ma.elapsedSec;
        const bElapsed = mb.elapsedSec;
        if (differentTimes(aElapsed, bElapsed)) {
          warn("economy-duration", economyMetrics, `Economy runs cover different elapsed durations (A: ${aElapsed}s, B: ${bElapsed}s). Set a common --duration and check whether either run stopped early.`);
        }
      }
      // A selected end-money or net-worth metric fails on a non-finite end below. Other metrics only report it.
      if ([ma.endMoney, ma.endNetWorth, mb.endMoney, mb.endNetWorth].some((amount) => !E.isFinite(amount))) {
        warn("economy-nonfinite", [], "The full-duration economy run left the selected engine's finite range; its end values are reported but not ranked.");
      }
      // First pass: record the comparison warnings of every metric. Results are built after, so a metric flagged
      // by any warning is withheld from every result's ranking and insights.
      const designPairs = selectedMetrics.map((metric) => {
        const design = getDesignPair(metric);
        if (design) {
          const aSessions = design.a.sessions;
          const bSessions = design.b.sessions;
          if (aSessions.length !== bSessions.length) {
            warn("design-draw-count", [metric], `Design measurements use different draw counts (A: ${aSessions.length}, B: ${bSessions.length}).`);
          }
          const aHorizons = aSessions.map((session) => session.horizonSec);
          const bHorizons = bSessions.map((session) => session.horizonSec);
          if (timeSamplesDiffer(aHorizons, bHorizons)) {
            warn("design-horizon", [metric], `Measured design sessions cover different horizons (A: ${describeTimes(aHorizons)}, B: ${describeTimes(bHorizons)}).`);
          }
          const aActive = aSessions.map((session) => session.activeSec);
          const bActive = bSessions.map((session) => session.activeSec);
          if (timeSamplesDiffer(aActive, bActive)) {
            warn("design-active-time", [metric], `Measured design sessions include different active play time (A: ${describeTimes(aActive)}, B: ${describeTimes(bActive)}).`);
          }
          const aReward = aSessions.map((session) => session.rewardSec);
          const bReward = bSessions.map((session) => session.rewardSec);
          if (timeSamplesDiffer(aReward, bReward)) {
            warn("design-reward-time", [metric], `Measured design sessions include different rewarded durations (A: ${describeTimes(aReward)}, B: ${describeTimes(bReward)}); milestone times follow the reward clock.`);
          }
          const aElapsed = aSessions.map((session) => session.elapsedSec);
          const bElapsed = bSessions.map((session) => session.elapsedSec);
          if (timeSamplesDiffer(aElapsed, bElapsed)) {
            warn("design-elapsed-time", [metric], `Measured design sessions cover different wall elapsed durations (A: ${describeTimes(aElapsed)}, B: ${describeTimes(bElapsed)}).`);
          }
          if ([...aSessions, ...bSessions].some((session) => session.budgetStops > 0)) {
            warn("design-step-limit", [metric], "Active play hit maxSteps in one or more measured design sessions; progression rates and waits describe the shortened play time.");
          }
        }
        return design;
      });
      // Economy metrics come from one seeded run per side. Design metrics come from their measured draws.
      const rankedSamples = Math.min(...designPairs.map((design) =>
        design ? Math.min(design.a.sessions.length, design.b.sessions.length) : 1));
      const warnings = Array.from(warningsByMessage, ([message, warning]) => ({ ...warning, message }));
      const flagged = new Set<string>(warnings.flatMap((warning) => warning.metrics));
      // A metric measured under mismatched conditions is not ranked. JSON, Markdown, and the chart read these
      // same results; the measured ranking stays in `detail.measuredBetter`.
      const results = selectedMetrics.map((metric, index) =>
        buildSingleCompareOutput({
          metric,
          E,
          aScenario,
          bScenario,
          ma,
          mb,
          da: designPairs[index]?.a,
          db: designPairs[index]?.b,
          maxDuration: flags["max-duration"],
          withheld: flagged,
        }));
      // The per-draw sessions have already supplied the warnings and sample counts.
      const designValues = designPairs.map((pair) => pair && { a: pair.a.value, b: pair.b.value });
      return { ma, mb, designValues, warnings, rankedSamples, results };
    }

    type Trial = ReturnType<typeof measureTrial> & Readonly<{ seed: number }>;
    /** Sorts trial indexes by one side's value of the metric at `index`, in the order its decision uses. */
    function trialOrder(trials: readonly Trial[], metric: CompareMetric, index: number, side: "a" | "b") {
      const economy = (at: number) => (side === "a" ? trials[at]!.ma : trials[at]!.mb);
      switch (metric) {
        case "endMoney":
          return (left: number, right: number) => E.cmp(economy(left).endMoney, economy(right).endMoney);
        case "endNetWorth":
          return (left: number, right: number) => E.cmp(economy(left).endNetWorth, economy(right).endNetWorth);
        case "droppedRate":
          return (left: number, right: number) => economy(left).droppedRate - economy(right).droppedRate;
        case "etaToTargetWorth": {
          const eta = (at: number) => toComparableEta(economy(at).etaToTargetWorth, flags["max-duration"]) ?? 0;
          return (left: number, right: number) => eta(left) - eta(right);
        }
        default: {
          const design = (at: number) => trials[at]!.designValues[index]?.[side] ?? 0;
          return (left: number, right: number) => design(left) - design(right);
        }
      }
    }

    const runId =
      flags["run-id"] ??
      deriveDeterministicRunId({
        command: "compare",
        seed,
        // The trial count changes what the run reports, not its base seed, so trial i keeps its seed as N grows.
        scope: seedCount === undefined ? identity : { ...identity, seeds: seedCount },
      });
    const outputMeta = buildOutputMeta({
      command: "compare",
      runId,
      seed,
      scenarioPath: [aPath, bPath],
      scenarios: {
        a: aScenario,
        b: bScenario,
      },
      pluginDigest: loaded.pluginDigest,
      effectiveEngine: engine.effectiveId,
    });

    let single: ReturnType<typeof measureTrial> | undefined;
    let results: Record<string, unknown>[];
    let comparisonWarnings: readonly (CompareWarning | SeedWarning)[];
    if (seedCount === undefined) {
      single = measureTrial(seed);
      results = single.results;
      comparisonWarnings = single.warnings;
    } else {
      const trials: Trial[] = compareTrialSeeds(seed, seedCount).map((trialSeed) => ({ ...measureTrial(trialSeed), seed: trialSeed }));
      comparisonWarnings = mergeSeedWarnings(trials);
      const withheld = new Set<string>(comparisonWarnings.flatMap((warning) => warning.metrics));
      results = selectedMetrics.map((metric, index) =>
        aggregateSeedMetric({
          metric,
          baseSeed: seed,
          withheld: withheld.has(metric),
          trials: trials.map((trial) => ({ seed: trial.seed, result: trial.results[index]! })),
          order: { a: trialOrder(trials, metric, index, "a"), b: trialOrder(trials, metric, index, "b") },
        }));
    }
    const flagged = new Set<string>(comparisonWarnings.flatMap((warning) => warning.metrics));
    const undetermined = results.filter((result) => result.better === "undetermined").length;
    const inconclusive = results.filter((result) => result.better === "inconclusive").length;
    const output =
      flags.bundle
        ? {
            bundle: flags.bundle,
            milestoneKey: effectiveMilestoneKey,
            results,
            summary: {
              winners: {
                a: results.filter((result) => result.better === "a").length,
                b: results.filter((result) => result.better === "b").length,
                tie: results.filter((result) => result.better === "tie").length,
                ...(undetermined > 0 ? { undetermined } : {}),
                ...(inconclusive > 0 ? { inconclusive } : {}),
              },
            },
          }
        : results[0]!;

    const reportMeta = comparisonWarnings.length ? { ...outputMeta, comparisonWarnings } : outputMeta;
    if (maxPoints !== undefined && single) {
      await writeChartArtifacts(
        flags,
        createChartData({
          kind: "compare",
          title: `Compare: A vs B`,
          source: { command: "compare", scenario: [aPath, bPath], seed, runId },
          compare: {
            labels: { a: aPath, b: bPath },
            kpis: compareReportKpis(results, flagged),
            ...(single.ma.progression && single.mb.progression ? { progression: { a: single.ma.progression, b: single.mb.progression } } : {}),
          },
        }),
      );
    }

    if (flags["artifact-out"]) {
      const aAbs = resolve(process.cwd(), aPath);
      const bAbs = resolve(process.cwd(), bPath);
      await writeCommandReplayArtifact({
        outPath: flags["artifact-out"],
        command: "compare",
        positional: [aAbs, bAbs],
        flags,
        forcedFlags: {
          "run-id": runId,
          seed,
          format: "json",
        },
        result: output,
        meta: reportMeta,
      });
    }

    await writeOutput({
      format: flags.format,
      outPath: flags.out,
      data: flags.format === "md" ? renderCompareMarkdown({
        aPath, bPath, settingsLines, results, milestoneKey: effectiveMilestoneKey,
        warnings: comparisonWarnings, samples: single?.rankedSamples,
        ...(seedCount === undefined ? {} : { seeds: { count: seedCount, baseSeed: seed } }),
      }) : output,
      meta: reportMeta,
    });
  },
});

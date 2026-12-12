import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "bun:test";
import { createNumberEngine } from "../engine/breakInfinity";
import { builtinModelFactories } from "../models/index";
import { compileScenario } from "../scenario/compile";
import { createModelRegistry } from "../scenario/registry";
import type { ScenarioV1 } from "../scenario/types";
import { validateScenarioV1 } from "../scenario/validate";
import { morrisScreening, sobolIndices } from "./analysis/globalSensitivity";
import { DesignSpaceRejected, mapUnit } from "./analysis/designSpace";
import { searchParameters } from "./analysis/parameterSearch";
import { analyzePrestigeCycle } from "./analysis/prestigeCycle";
import { noResetBaselineNetWorth, summarizeResetPolicy, analyzeResetLayers } from "./analysis/resetInsights";
import { analyzeResetPolicies } from "./analysis/resetOptimization";
import { summarizeSamples, normalQuantile, quantileInterval } from "./analysis/sampleStats";
import { runScenario } from "./simulator";
import {
  countStochasticOutcomes,
  expectedStochasticIncomeFactor,
  parseStochasticSpec,
  stochasticTickOutcome,
  stochasticUniform,
} from "./stochastic";
import { builtinStrategyFactories } from "./strategy/builtins";
import { createStrategyRegistry } from "./strategy/registry";
import type { CompiledScenario } from "./types";

const tutorialDir = resolve(import.meta.dir, "../../../../examples/tutorials");
const tutorial = (name: string): ScenarioV1 => JSON.parse(readFileSync(resolve(tutorialDir, name), "utf8")) as ScenarioV1;
const E = createNumberEngine();

function compile(raw: ScenarioV1): CompiledScenario<number, string, any> {
  const registry = createModelRegistry(builtinModelFactories());
  const strategies = createStrategyRegistry([...builtinStrategyFactories]);
  const checked = validateScenarioV1(raw, registry, strategies);
  if (!checked.ok) throw new Error(JSON.stringify(checked.issues));
  return compileScenario<number, string, any>({ E, scenario: checked.scenario!, registry, strategyRegistry: strategies });
}

function withStochastic(raw: ScenarioV1, stochastic: unknown, durationSec = 900): ScenarioV1 {
  return {
    ...raw,
    clock: { ...raw.clock, durationSec },
    model: { ...raw.model, params: { ...(raw.model.params as object), stochastic } },
  } as ScenarioV1;
}

const spec = {
  crit: { chance: 0.1, multiplier: 5 },
  drops: [{ id: "chest", ratePerSec: 0.02, rewardIncomeSec: 60 }],
  events: [{ id: "frenzy", windowSec: 300, chance: 0.5, durationSec: 30, incomeMultiplier: 7 }],
};

describe("stochastic events", () => {
  it("draws the same outcome for the same seed, stream, and index", () => {
    expect(stochasticUniform(7, "crit", 12)).toBe(stochasticUniform(7, "crit", 12));
    expect(stochasticUniform(7, "crit", 12)).not.toBe(stochasticUniform(8, "crit", 12));
    const parsed = parseStochasticSpec(spec);
    expect(stochasticTickOutcome(parsed, 3, 120, 1)).toEqual(stochasticTickOutcome(parsed, 3, 120, 1));
  });

  it("hits the configured rates within a fixed tolerance", () => {
    const parsed = parseStochasticSpec(spec);
    const counts = countStochasticOutcomes(parsed, 11, { startT: 0, dt: 1, ticks: 200_000 });
    expect(counts.crits / 200_000).toBeGreaterThan(0.095);
    expect(counts.crits / 200_000).toBeLessThan(0.105);
    const dropRate = counts.drops.chest! / 200_000;
    expect(dropRate).toBeGreaterThan((1 - Math.exp(-0.02)) * 0.9);
    expect(dropRate).toBeLessThan((1 - Math.exp(-0.02)) * 1.1);
    expect(expectedStochasticIncomeFactor(parsed, 1)).toBeGreaterThan(1);
  });

  it("rejects duplicate ids and an event longer than its window", () => {
    expect(() => parseStochasticSpec({ drops: [spec.drops[0], spec.drops[0]] })).toThrow();
    expect(() => parseStochasticSpec({ events: [{ ...spec.events[0], durationSec: 400 }] })).toThrow();
  });

  it("makes the exponential model seed-dependent and drops the analytic shortcut", () => {
    const raw = withStochastic(tutorial("26-exponential-forge-v1.json"), spec);
    const end = (seed: number) => {
      const compiled = compile(raw);
      return runScenario({ ...compiled, ctx: { ...compiled.ctx, seed } }).end.wallet.money.amount;
    };
    expect(end(1)).toBe(end(1));
    expect(end(1)).not.toBe(end(2));
    expect(compile(raw).model.analytic?.(compile(raw).ctx, compile(raw).initial) ?? null).toBeNull();
    // Without a stochastic block the model keeps its deterministic path.
    const plain = compile({ ...raw, model: { ...raw.model, params: { ...(raw.model.params as object), stochastic: undefined } } } as ScenarioV1);
    expect(runScenario({ ...plain, ctx: { ...plain.ctx, seed: 1 } }).end.wallet.money.amount).toBe(
      runScenario({ ...plain, ctx: { ...plain.ctx, seed: 2 } }).end.wallet.money.amount,
    );
  });
});

describe("sample statistics", () => {
  it("matches the normal quantile and brackets the median", () => {
    expect(normalQuantile(0.975)).toBeCloseTo(1.959964, 5);
    const values = Array.from({ length: 1001 }, (_, i) => i);
    const summary = summarizeSamples(values, { quantiles: [0.5, 0.9] });
    expect(summary.mean).toBe(500);
    expect(summary.quantiles[0]!.value).toBe(500);
    expect(summary.quantiles[0]!.interval!.lower).toBeLessThan(500);
    expect(summary.quantiles[0]!.interval!.upper).toBeGreaterThan(500);
    expect(summary.meanInterval!.lower).toBeLessThan(500);
  });

  it("leaves an interval null when the draws cannot support it", () => {
    const summary = summarizeSamples([1, 2, 3], { quantiles: [0.9] });
    expect(summary.quantiles[0]!.interval).toBeNull();
    expect(summarizeSamples([4]).meanInterval).toBeNull();
    expect(() => summarizeSamples([])).toThrow();
  });
});

describe("global sensitivity", () => {
  const params = [
    { id: "x1", min: -Math.PI, max: Math.PI },
    { id: "x2", min: -Math.PI, max: Math.PI },
    { id: "x3", min: -Math.PI, max: Math.PI },
  ];
  const ishigami = (v: Readonly<Record<string, number>>) =>
    Math.sin(v.x1!) + 7 * Math.sin(v.x2!) ** 2 + 0.1 * v.x3! ** 4 * Math.sin(v.x1!);

  it("recovers the Ishigami Sobol indices", () => {
    const result = sobolIndices({ parameters: params, evaluate: ishigami, seed: 42, maxRuns: 5 * 8192, bootstrap: 50 });
    const byId = Object.fromEntries(result.parameters.map((row) => [row.id, row]));
    expect(byId.x1!.firstOrder.value!).toBeCloseTo(0.314, 1);
    expect(byId.x2!.firstOrder.value!).toBeCloseTo(0.442, 1);
    expect(Math.abs(byId.x3!.firstOrder.value!)).toBeLessThan(0.05);
    expect(byId.x1!.totalOrder.value!).toBeCloseTo(0.558, 1);
    expect(byId.x3!.totalOrder.value!).toBeCloseTo(0.244, 1);
    expect(result.ranking).toEqual(["x1", "x2", "x3"]);
    expect(result.runs).toBe(5 * 8192);
    expect(byId.x1!.totalOrder.interval!.lower).toBeLessThan(byId.x1!.totalOrder.value!);
  });

  it("ranks a linear function by Morris mu* and is seed-stable", () => {
    const linear = (v: Readonly<Record<string, number>>) => 10 * v.a! + v.b!;
    const parameters = [
      { id: "a", min: 0, max: 1 },
      { id: "b", min: 0, max: 1 },
      { id: "c", min: 0, max: 1 },
    ];
    const first = morrisScreening({ parameters, evaluate: linear, seed: 5, maxRuns: 40 });
    expect(first.trajectories).toBe(10);
    expect(first.runs).toBe(40);
    expect(first.ranking).toEqual(["a", "b", "c"]);
    const a = first.parameters.find((row) => row.id === "a")!;
    expect(a.muStar).toBeCloseTo(10, 9);
    expect(a.sigma).toBeCloseTo(0, 9);
    expect(JSON.stringify(morrisScreening({ parameters, evaluate: linear, seed: 5, maxRuns: 40 }))).toBe(JSON.stringify(first));
  });

  it("refuses a budget below one design and counts failed runs", () => {
    expect(() => morrisScreening({ parameters: params, evaluate: ishigami, seed: 1, maxRuns: 7 })).toThrow(DesignSpaceRejected);
    const flaky = morrisScreening({ parameters: params, evaluate: (_v, i) => (i % 5 === 0 ? null : i), seed: 1, maxRuns: 40 });
    expect(flaky.failedRuns).toBeGreaterThan(0);
  });
});

describe("parameter search", () => {
  const parameters = [
    { id: "x", min: 0, max: 1 },
    { id: "y", min: 1, max: 100, scale: "log" as const },
  ];
  const bowl = (v: Readonly<Record<string, number>>) => (v.x! - 0.3) ** 2 + (Math.log10(v.y!) - 1) ** 2;

  it("maps log and integer parameters", () => {
    expect(mapUnit({ id: "y", min: 1, max: 100, scale: "log" }, 0.5)).toBeCloseTo(10, 9);
    expect(mapUnit({ id: "n", min: 1, max: 5, integer: true }, 0.49)).toBe(3);
  });

  it("covers a grid within maxRuns and finds the bowl", () => {
    const result = searchParameters({ parameters, evaluate: bowl, method: "grid", seed: 0, maxRuns: 121 });
    expect(result.gridLevels).toBe(11);
    expect(result.runs).toBe(121);
    expect(result.best!.values.x).toBeCloseTo(0.3, 9);
    expect(result.best!.values.y).toBeCloseTo(10, 6);
  });

  it("runs a seeded GA that is reproducible and honors maxRuns", () => {
    const run = () => searchParameters({ parameters, evaluate: bowl, method: "ga", seed: 9, maxRuns: 200 });
    const first = run();
    expect(first.runs).toBeLessThanOrEqual(200);
    expect(first.stoppedBy).toBe("max-runs");
    expect(first.best!.score!).toBeLessThan(0.01);
    expect(JSON.stringify(run())).toBe(JSON.stringify(first));
    const random = searchParameters({ parameters, evaluate: bowl, method: "random", seed: 9, maxRuns: 50, sense: "maximize" });
    expect(random.sense).toBe("maximize");
    expect(random.best!.score).toBe(Math.max(...random.top.map((row) => row.score!)));
  });

  it("stops on the time limit with an injected clock", () => {
    let clock = 0;
    const result = searchParameters({
      parameters,
      evaluate: (v) => {
        clock += 10;
        return bowl(v);
      },
      method: "random",
      seed: 1,
      maxRuns: 1000,
      timeLimitMs: 35,
      now: () => clock,
    });
    expect(result.stoppedBy).toBe("time-limit");
    expect(result.runs).toBe(4);
  });
});

describe("reset cycle analysis", () => {
  const prestige = tutorial("27-prestige-loop-v1.json");

  it("prestige-cycle reports the pending reset instead of 0 points per hour", () => {
    const result = analyzePrestigeCycle({
      scenario: compile(prestige),
      scan: { fromSec: 600, toSec: 1800, stepSec: 600 },
      horizonSec: 5400,
      cycles: 3,
      objective: "pointsPerHour",
    });
    for (const row of result.rows) expect(Number(row.pointsPerHour)).toBeGreaterThan(0);
  });

  it("summarizes ROI, timing window, and stability from a reset policy", () => {
    const request = {
      createScenario: () => compile(prestige),
      scan: { fromSec: 600, toSec: 1800, stepSec: 600 },
      horizonSec: 5400,
      cycleBudget: 10,
      objective: "cumulative-reset-reward" as const,
      recovery: { metric: "pre-reset-net-worth" as const },
      stability: { minObservedCycles: 3, windows: [2, 3], absoluteTolerance: "0", relativeTolerance: 0.5 },
    };
    const artifact = analyzeResetPolicies(request);
    const baseline = noResetBaselineNetWorth(compile(prestige), 5400);
    const insights = summarizeResetPolicy(artifact, { baselineNetWorth: String(baseline) });
    expect(insights.optimalIntervalSec).toBe(artifact.best.intervalSec);
    expect(insights.rows).toHaveLength(3);
    for (const row of insights.rows) {
      expect(row.rewardPerHour!).toBeGreaterThan(0);
      // 1200s leaves a 600s tail; 600s and 1800s end on a reset, where ROI is not read.
      expect(row.roiVsNoReset === null).toBe(row.intervalSec !== 1200);
    }
    expect(insights.timingWindow.fromSec).toBeLessThanOrEqual(insights.optimalIntervalSec);
    expect(insights.hints.length).toBeGreaterThan(0);

    const layers = analyzeResetLayers([
      { id: "prestige", request: () => request },
      {
        id: "prestige-again",
        request: (inner) => ({ ...request, scan: { fromSec: inner!.insights.optimalIntervalSec, toSec: inner!.insights.optimalIntervalSec, stepSec: 1 } }),
      },
    ]);
    expect(layers.map((layer) => layer.id)).toEqual(["prestige", "prestige-again"]);
    expect(layers[1]!.artifact.candidates).toHaveLength(1);
  });
});

/** P(B = k) for B ~ Binomial(n, q), summed over [from, to]. */
function binomialMass(n: number, q: number, from: number, to: number): number {
  let logPmf = n * Math.log1p(-q);
  let sum = 0;
  for (let k = 0; k <= n; k += 1) {
    if (k >= from && k <= to) sum += Math.exp(logPmf);
    logPmf += Math.log(n - k) - Math.log(k + 1) + Math.log(q) - Math.log1p(-q);
  }
  return sum;
}

describe("analysis correctness follow-ups", () => {
  it("centers Sobol first-order estimates so a constant offset does not change the indices", () => {
    const unit = [
      { id: "x1", min: 0, max: 1 },
      { id: "x2", min: 0, max: 1 },
    ];
    // Var(x1) = 1/12 and Var(2 x2) = 4/12: S1 = ST = 0.2 and 0.8, whatever the offset.
    for (const offset of [0, 1e6]) {
      const result = sobolIndices({ parameters: unit, evaluate: (v) => offset + v.x1! + 2 * v.x2!, seed: 42, maxRuns: 4 * 4096, bootstrap: 0 });
      const byId = Object.fromEntries(result.parameters.map((row) => [row.id, row]));
      expect(byId.x1!.firstOrder.value!).toBeCloseTo(0.2, 1);
      expect(byId.x2!.firstOrder.value!).toBeCloseTo(0.8, 1);
      expect(byId.x1!.totalOrder.value!).toBeCloseTo(0.2, 1);
      expect(byId.x2!.totalOrder.value!).toBeCloseTo(0.8, 1);
    }
    const params = [
      { id: "x1", min: -Math.PI, max: Math.PI },
      { id: "x2", min: -Math.PI, max: Math.PI },
      { id: "x3", min: -Math.PI, max: Math.PI },
    ];
    const shifted = sobolIndices({
      parameters: params,
      evaluate: (v) => 1e6 + Math.sin(v.x1!) + 7 * Math.sin(v.x2!) ** 2 + 0.1 * v.x3! ** 4 * Math.sin(v.x1!),
      seed: 42,
      maxRuns: 5 * 8192,
      bootstrap: 50,
    });
    const byId = Object.fromEntries(shifted.parameters.map((row) => [row.id, row]));
    expect(byId.x1!.firstOrder.value!).toBeCloseTo(0.314, 1);
    expect(byId.x2!.firstOrder.value!).toBeCloseTo(0.442, 1);
    expect(Math.abs(byId.x3!.firstOrder.value!)).toBeLessThan(0.05);
    expect(byId.x1!.firstOrder.interval!.upper - byId.x1!.firstOrder.interval!.lower).toBeLessThan(0.2);
  });

  it("picks the exact equal-tailed order statistics for a quantile interval", () => {
    const values = Array.from({ length: 20 }, (_, i) => i + 1);
    // Bin(20, 0.5): P(B <= 5) = 0.0207 and P(B >= 15) = 0.0207, so ranks 6 and 15 hold 95% with nothing to spare.
    expect(summarizeSamples(values, { quantiles: [0.5] }).quantiles[0]!.interval).toEqual({ lower: 6, upper: 15 });
    for (const [n, q] of [[30, 0.5], [100, 0.9], [200, 0.1], [1000, 0.5]] as const) {
      const sorted = Array.from({ length: n }, (_, i) => i + 1);
      const interval = summarizeSamples(sorted, { quantiles: [q] }).quantiles[0]!.interval!;
      const lower = interval.lower;
      const upper = interval.upper;
      // [X(l), X(u)] covers the q-quantile when l <= B <= u - 1.
      expect(binomialMass(n, q, lower, upper - 1)).toBeGreaterThanOrEqual(0.95);
      expect(binomialMass(n, q, 0, lower - 1)).toBeLessThanOrEqual(0.025);
      expect(binomialMass(n, q, 0, lower)).toBeGreaterThan(0.025);
      expect(binomialMass(n, q, upper, n)).toBeLessThanOrEqual(0.025);
      expect(binomialMass(n, q, upper - 1, n)).toBeGreaterThan(0.025);
    }
  });

  it("keeps a quantile endpoint when its binomial tail equals the cutoff", () => {
    // With three draws, both tails of the full median interval are exactly 1/8.
    const median = (confidence: number) => summarizeSamples([1, 2, 3], { confidence, quantiles: [0.5] }).quantiles[0]!.interval;
    expect(median(0.75)).toEqual({ lower: 1, upper: 3 });
    expect(median(0.75 + Number.EPSILON)).toBeNull();
    expect(quantileInterval([1, 2, 3, 4, 5], 0.5, 0.625)).toEqual({ lower: 2, upper: 4 });
  });

  it("keeps both order-statistic tails accurate at high confidence", () => {
    const values = Array.from({ length: 1000 }, (_, i) => i + 1);
    // Reference ranks from exact integer sums of binomial coefficients for q = 1/10, 1/2, 9/10.
    const summary = summarizeSamples(values, { confidence: 0.99999999999999 });
    expect(summary.quantiles.map((row) => row.interval)).toEqual([
      { lower: 35, upper: 182 },
      { lower: 378, upper: 623 },
      { lower: 819, upper: 966 },
    ]);
  });

  it("supports the greatest representable confidence below one", () => {
    const values = Array.from({ length: 1000 }, (_, i) => i + 1);
    const summary = summarizeSamples(values, { confidence: 1 - Number.EPSILON / 2, quantiles: [0.5] });
    expect(summary.meanInterval!.lower).toBeCloseTo(500.5 - 75.73639342, 5);
    expect(summary.meanInterval!.upper).toBeCloseTo(500.5 + 75.73639342, 5);
    expect(summary.quantiles[0]!.interval).toEqual({ lower: 370, upper: 631 });
  });

  it("finds both ranks when the initial probabilities underflow", () => {
    const values = Array.from({ length: 5000 }, (_, i) => i + 1);
    const summary = summarizeSamples(values, { quantiles: [0.5] });
    expect(summary.quantiles[0]!.interval).toEqual({ lower: 2431, upper: 2570 });
    expect(quantileInterval(values, 0.5, 1)).toBeNull();
    expect(quantileInterval(values, 0.5, Number.NaN)).toBeNull();
  });

  it("matches the expected stochastic factor to the simulated long-run mean", () => {
    // Two events that share the first half of every window: x4 half the time, x1 otherwise.
    const overlap = parseStochasticSpec({
      events: [
        { id: "a", windowSec: 10, chance: 1, durationSec: 5, incomeMultiplier: 2 },
        { id: "b", windowSec: 10, chance: 1, durationSec: 5, incomeMultiplier: 2 },
      ],
    });
    expect(expectedStochasticIncomeFactor(overlap, 1)).toBeCloseTo(2.5, 12);
    expect(countStochasticOutcomes(overlap, 1, { dt: 1, ticks: 1000 }).meanFactor).toBeCloseTo(2.5, 12);
    // A 60 s step reads a 30 s event in a 300 s window on one tick in five, not one tenth of the time.
    const coarse = parseStochasticSpec({ events: [{ id: "rush", windowSec: 300, chance: 1, durationSec: 30, incomeMultiplier: 3 }] });
    expect(countStochasticOutcomes(coarse, 1, { dt: 60, ticks: 500 }).meanFactor).toBeCloseTo(1.4, 12);
    expect(expectedStochasticIncomeFactor(coarse, 60)).toBeCloseTo(1.4, 12);
    // A window far longer than the swept ticks boosts only the first tick, not every tick.
    const rare = parseStochasticSpec({ events: [{ id: "eclipse", windowSec: 1e10, chance: 1, durationSec: 1, incomeMultiplier: 3 }] });
    expect(expectedStochasticIncomeFactor(rare, 1)).toBeCloseTo(1 + 2 / 1_000_000, 12);
    // A window a hair longer than dt looks like a one-tick period, but every later tick lands just before its window.
    const drifting = parseStochasticSpec({ events: [{ id: "drift", windowSec: 1.0000000001, chance: 1, durationSec: 0.1, incomeMultiplier: 3 }] });
    expect(expectedStochasticIncomeFactor(drifting, 1)).toBeCloseTo(1 + 2 / 1_000_000, 12);
    // A random mix: the draw-averaged mean converges to the expectation.
    const mixed = parseStochasticSpec({
      crit: { chance: 0.1, multiplier: 5 },
      drops: [{ id: "chest", ratePerSec: 0.02, rewardIncomeSec: 60 }],
      events: [
        { id: "frenzy", windowSec: 300, chance: 0.5, durationSec: 30, incomeMultiplier: 7 },
        { id: "rush", windowSec: 120, chance: 0.4, durationSec: 40, incomeMultiplier: 2 },
      ],
    });
    let sum = 0;
    const seeds = 40;
    for (let seed = 1; seed <= seeds; seed += 1) sum += countStochasticOutcomes(mixed, seed, { dt: 1, ticks: 36_000 }).meanFactor;
    const expected = expectedStochasticIncomeFactor(mixed, 1);
    expect(Math.abs(sum / seeds / expected - 1)).toBeLessThan(0.02);
  });

  it("refuses a grid that cannot vary every parameter instead of pinning the last ones", () => {
    const parameters = Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, min: 0, max: 1 }));
    const sum = (v: Readonly<Record<string, number>>) => Object.values(v).reduce((a, b) => a + b, 0);
    expect(() => searchParameters({ parameters, evaluate: sum, method: "grid", seed: 0, maxRuns: 100 })).toThrow(DesignSpaceRejected);
    expect(() => searchParameters({ parameters, evaluate: sum, method: "grid", seed: 0, maxRuns: 100 })).toThrow(/256/);
    const full = searchParameters({ parameters, evaluate: sum, method: "grid", seed: 0, maxRuns: 256 });
    expect(full.runs).toBe(256);
    expect(full.gridLevels).toBe(2);
  });

  it("prestige-cycle counts a pending reset only when the reset could be applied", () => {
    const prestige = tutorial("27-prestige-loop-v1.json");
    const gated = {
      ...prestige,
      model: { ...prestige.model, params: { ...(prestige.model.params as any), prestige: { ...(prestige.model.params as any).prestige, minRunSec: 3600 } } },
    } as ScenarioV1;
    const result = analyzePrestigeCycle({
      scenario: compile(gated),
      scan: { fromSec: 600, toSec: 1800, stepSec: 600 },
      horizonSec: 5400,
      cycles: 3,
      objective: "pointsPerHour",
    });
    for (const row of result.rows) expect(Number(row.pointsPerHour)).toBe(0);
  });

  it("runs the no-reset baseline to the horizon even when the scenario stops early", () => {
    const prestige = tutorial("27-prestige-loop-v1.json");
    const stopping = { ...prestige, clock: { ...prestige.clock, untilExpr: "t >= 100" } } as ScenarioV1;
    const worth = noResetBaselineNetWorth(compile(stopping), 1200);
    expect(worth).toBe(noResetBaselineNetWorth(compile(prestige), 1200));
  });
});

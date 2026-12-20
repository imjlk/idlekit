import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "bun:test";
import { createBreakInfinityEngine, createNumberEngine } from "../engine/breakInfinity";
import type { Engine } from "../engine/types";
import { compileScenario } from "../scenario/compile";
import { createModelRegistry } from "../scenario/registry";
import { createStrategyRegistry } from "../sim/strategy/registry";
import type { ScenarioV1 } from "../scenario/types";
import { validateScenarioV1 } from "../scenario/validate";
import { analyzeGrowth } from "../sim/analysis/growth";
import { executeResetCycles, resetAdapterFor } from "../sim/analysis/resetCycle";
import { analyzeResetPolicies } from "../sim/analysis/resetOptimization";
import { runScenario } from "../sim/simulator";
import { builtinStrategyFactories } from "../sim/strategy/builtins";
import type { CompiledScenario, SimContext, SimState } from "../sim/types";
import {
  analyzeProductionChain,
  builtinModelFactories,
  builtinModelParamsJsonSchemas,
  createExponentialModel,
  createMultiCurrencyModel,
  createPrestigeModel,
  createProductionChainModel,
  exponentialParamsSchema,
  multiCurrencyParamsSchema,
  previewPrestigeGain,
  prestigePointsFor,
  prestigeParamsSchema,
  productionChainParamsSchema,
  recipeOrder,
  PRESTIGE_RESET_ACTION_ID,
  type ExponentialParamsInput,
  type ProductionChainParamsInput,
  BuiltinModelRangeError,
} from "./index";
import { applySoftCap, geometricSeries } from "./shared";

const tutorialDir = resolve(import.meta.dir, "../../../../examples/tutorials");
const tutorial = (name: string): ScenarioV1 => JSON.parse(readFileSync(resolve(tutorialDir, name), "utf8")) as ScenarioV1;

const TUTORIALS = {
  exponential: "26-exponential-forge-v1.json",
  prestige: "27-prestige-loop-v1.json",
  multiCurrency: "28-twin-currency-v1.json",
  productionChain: "29-factory-chain-v1.json",
} as const;

const registry = () => createModelRegistry(builtinModelFactories());
const strategies = () => createStrategyRegistry([...builtinStrategyFactories]);

function validate(scenario: unknown) {
  return validateScenarioV1(scenario, registry(), strategies());
}

function compile<N>(E: Engine<N>, raw: ScenarioV1, patch?: (scenario: ScenarioV1) => ScenarioV1): CompiledScenario<N, string, any> {
  const checked = validate(patch ? patch(raw) : raw);
  if (!checked.ok) throw new Error(JSON.stringify(checked.issues));
  return compileScenario<N, string, any>({ E, scenario: checked.scenario!, registry: registry(), strategyRegistry: strategies() });
}

function short(raw: ScenarioV1, durationSec: number): ScenarioV1 {
  return { ...raw, clock: { ...raw.clock, durationSec } };
}

function ctxFor<N, Vars>(E: Engine<N>): SimContext<N, "C", Vars> {
  return { E, unit: { code: "C" }, stepSec: 1 } as SimContext<N, "C", Vars>;
}

function stateFor<Vars>(vars: Vars, money = 0, t = 0): SimState<number, "C", Vars> {
  return {
    t,
    wallet: { money: { unit: { code: "C" }, amount: money }, bucket: 0 },
    maxMoneyEver: { unit: { code: "C" }, amount: money },
    prestige: { count: 0, points: 0, multiplier: 1 },
    vars,
  };
}

/** A run's observable result: end state and every committed action. */
function fingerprint(run: ReturnType<typeof runScenario<number, string, unknown>>): string {
  return JSON.stringify({ end: run.end, actions: run.actionsLog });
}

describe("built-in model registry", () => {
  it("registers five factories with distinct ids at version 1", () => {
    const ids = builtinModelFactories().map((factory) => `${factory.id}@${factory.version}`);
    expect(ids).toEqual(["exponential@1", "prestige@1", "multi-currency@1", "production-chain@1", "stage-combat@1"]);
    for (const factory of builtinModelFactories()) {
      expect(factory.paramsSchema).toBeDefined();
      expect(factory.varsSchema).toBeDefined();
    }
  });

  for (const [kind, name] of Object.entries(TUTORIALS)) {
    it(`${kind}: the tutorial validates, compiles, and replays bit-for-bit`, () => {
      const raw = short(tutorial(name), 600);
      expect(validate(raw).ok).toBe(true);
      const E = createNumberEngine();
      const first = runScenario(compile(E, raw));
      const second = runScenario(compile(E, raw));
      expect(first.actionsLog?.length ?? 0).toBeGreaterThan(0);
      expect(fingerprint(second)).toBe(fingerprint(first));
    });

    it(`${kind}: the tutorial runs on the break_infinity engine with the same purchases`, () => {
      const raw = short(tutorial(name), 300);
      const numeric = runScenario(compile(createNumberEngine(), raw));
      const big = runScenario(compile(createBreakInfinityEngine(), raw));
      expect(big.actionsLog?.map((entry) => entry.actionId)).toEqual(numeric.actionsLog?.map((entry) => entry.actionId));
      const money = Number(big.end.wallet.money.amount.toString());
      expect(Math.abs(money - numeric.end.wallet.money.amount)).toBeLessThanOrEqual(1e-6 * Math.max(1, numeric.end.wallet.money.amount));
    });

    it(`${kind}: analyzeGrowth reads the run on both series`, () => {
      const compiled = compile(createNumberEngine(), short(tutorial(name), 600));
      const run = runScenario(compiled);
      const money = analyzeGrowth({ run, series: "money", windowSec: 60 });
      const netWorth = analyzeGrowth({ run, series: "netWorth", windowSec: 60, scenario: compiled });
      expect(money.segments.length).toBeGreaterThan(0);
      expect(netWorth.segments.length).toBeGreaterThan(0);
    });
  }

  it("accepts a scenario that omits model params and vars where every field has a default", () => {
    const raw = tutorial(TUTORIALS.exponential);
    const bare = { ...raw, model: { id: "exponential", version: 1 }, initial: { ...raw.initial, vars: undefined } };
    expect(validate(bare).ok).toBe(true);
  });
});

describe("exponential", () => {
  const E = createNumberEngine();

  it("sums a geometric generator: income(L) = idle + base * (g^L - 1) / (g - 1)", () => {
    const model = createExponentialModel<number, "C">({ idleIncome: "2", baseIncome: "3", growthRate: 1.07 });
    const income = model.income(ctxFor(E), stateFor({ level: 5 })).amount;
    expect(income).toBeCloseTo(2 + (3 * (Math.pow(1.07, 5) - 1)) / 0.07, 9);
  });

  it("prices a bulk buy as the geometric sum and quotes its exact income delta", () => {
    const model = createExponentialModel<number, "C">({ costBase: "10", costGrowth: 1.15, growthRate: 1.1 });
    const ctx = ctxFor<number, { level?: number }>(E);
    const state = stateFor({ level: 3 });
    const action = model.actions(ctx, state)[0]!;
    const quote = action.bulk!(ctx, state).find((entry) => entry.size === 10)!;
    expect(quote.cost!.amount).toBeCloseTo((10 * Math.pow(1.15, 3) * (Math.pow(1.15, 10) - 1)) / 0.15, 6);
    const after = action.apply(ctx, state, 10);
    expect(after.vars.level).toBe(13);
    const delta = model.income(ctx, after).amount - model.income(ctx, state).amount;
    expect(quote.deltaIncomePerSec!.amount).toBeCloseTo(delta, 9);
  });

  it("stops at maxLevel and clips bulk sizes to what is left", () => {
    const model = createExponentialModel<number, "C">({ maxLevel: 12 });
    const ctx = ctxFor<number, { level?: number }>(E);
    const action = model.actions(ctx, stateFor({ level: 0 }))[0]!;
    expect(action.bulk!(ctx, stateFor({ level: 0 })).map((quote) => quote.size)).toEqual([1, 10]);
    expect(action.bulk!(ctx, stateFor({ level: 5 })).map((quote) => quote.size)).toEqual([1]);
    expect(action.canApply(ctx, stateFor({ level: 12 }))).toBe(false);
    expect(model.milestones!(ctx, stateFor({ level: 11 }), stateFor({ level: 12 }))).toContain("exponential.max-level");
  });

  it("applies pow, sqrt, and log soft caps above startsAt only", () => {
    const at = (softCap: NonNullable<ExponentialParamsInput["softCap"]>, level: number) =>
      createExponentialModel<number, "C">({ idleIncome: "0", baseIncome: "100", growthRate: 1, softCap }).income(ctxFor(E), stateFor({ level })).amount;
    expect(at({ startsAt: "1000", strength: 0.5 }, 5)).toBe(500);
    expect(at({ startsAt: "1000", strength: 0.5 }, 40)).toBeCloseTo(1000 * Math.pow(4, 0.5), 9);
    expect(at({ kind: "sqrt", startsAt: "1000" }, 90)).toBeCloseTo(1000 * 3, 9);
    expect(at({ kind: "log", startsAt: "1000", strength: 0.5 }, 100)).toBeCloseTo(1000 * (1 + 0.5 * Math.log(10)), 9);
  });

  it("reports linear analytic hints when growthRate is 1 without a soft cap, and custom otherwise", () => {
    const ctx = ctxFor<number, { level?: number }>(E);
    expect(createExponentialModel<number, "C">({ growthRate: 1 }).analytic!(ctx, stateFor({ level: 4 }))?.incomeKind).toBe("linear");
    expect(createExponentialModel<number, "C">({ growthRate: 1.05 }).analytic!(ctx, stateFor({ level: 4 }))?.incomeKind).toBe("custom");
  });

  it("scales income with the prestige multiplier", () => {
    const model = createExponentialModel<number, "C">({ baseIncome: "1", growthRate: 1 });
    const base = stateFor({ level: 4 });
    expect(model.income(ctxFor(E), { ...base, prestige: { ...base.prestige, multiplier: 3 } }).amount).toBe(3 * model.income(ctxFor(E), base).amount);
  });

  it("stays finite past 1e308 on break_infinity", () => {
    const B = createBreakInfinityEngine();
    const model = createExponentialModel<ReturnType<typeof B.from>, "C">({ growthRate: 2, costGrowth: 2 });
    const ctx = { E: B, unit: { code: "C" }, stepSec: 1 } as SimContext<ReturnType<typeof B.from>, "C", { level?: number }>;
    const state = {
      t: 0,
      wallet: { money: { unit: { code: "C" as const }, amount: B.zero() }, bucket: B.zero() },
      maxMoneyEver: { unit: { code: "C" as const }, amount: B.zero() },
      prestige: { count: 0, points: B.zero(), multiplier: B.from(1) },
      vars: { level: 2000 },
    };
    const income = model.income(ctx, state).amount;
    expect(B.isFinite(income)).toBe(true);
    expect(B.absLog10(income)).toBeGreaterThan(600);
  });

  it("rejects out-of-range params through scenario validation", () => {
    const raw = tutorial(TUTORIALS.exponential);
    const bad = { ...raw, model: { ...raw.model, params: { growthRate: 0.5 } } };
    expect(validate(bad).ok).toBe(false);
    expect(exponentialParamsSchema.safeParse({ costBase: "-1" }).success).toBe(false);
    expect(exponentialParamsSchema.safeParse({ softCap: { startsAt: "10", strength: 1.5 } }).success).toBe(false);
  });
});

describe("prestige", () => {
  const E = createNumberEngine();
  const rules = (patch: object = {}) => prestigeParamsSchema.parse({ prestige: { requirement: "1e6", ...patch } }).prestige;

  it("grants root and log10 points above the requirement and none below", () => {
    expect(prestigePointsFor(E, rules(), 9e5)).toBe(0);
    expect(prestigePointsFor(E, rules(), 4e6)).toBe(2);
    expect(prestigePointsFor(E, rules({ formula: { kind: "root", scale: 3, exponent: 0.5 } }), 9e6)).toBe(9);
    expect(prestigePointsFor(E, rules({ formula: { kind: "log10", scale: 1 } }), 1e8)).toBe(3);
  });

  it("previews the next gain and multiplier in additive and compound modes", () => {
    const additive = previewPrestigeGain(E, { prestige: { requirement: "1e6", multiplierPerPoint: 0.1 } }, 4e6, 3);
    expect(additive).toEqual({ eligible: true, gainedPoints: 2, nextPoints: 5, nextMultiplier: 1.5 });
    const compound = previewPrestigeGain(E, { prestige: { requirement: "1e6", multiplierPerPoint: 0.1, multiplierMode: "compound" } }, 4e6);
    expect(compound.nextMultiplier).toBeCloseTo(1.21, 12);
    expect(previewPrestigeGain(E, { prestige: { requirement: "1e6", minGain: 3 } }, 4e6).eligible).toBe(false);
  });

  it("resets the run, keeps levels and points, and refuses before minRunSec", () => {
    const model = createPrestigeModel<number, "C">({
      generator: { costBase: "10" },
      prestige: { requirement: "1e3", multiplierPerPoint: 0.5, minRunSec: 100, starterCash: "25", keepLevels: 2 },
    });
    const ctx = ctxFor<number, { level?: number; runStartT?: number }>(E);
    const reset = model.actions(ctx, stateFor({ level: 10, runStartT: 0 })).find((action) => action.id === PRESTIGE_RESET_ACTION_ID)!;
    expect(reset.kind).toBe("prestige");
    expect(reset.cost(ctx, stateFor({ level: 10, runStartT: 0 }))).toBeNull();
    expect(reset.canApply(ctx, stateFor({ level: 10, runStartT: 0 }, 1e5, 50))).toBe(false);
    const ready = stateFor({ level: 10, runStartT: 0 }, 1e5, 150);
    expect(reset.canApply(ctx, ready)).toBe(true);
    const after = reset.apply(ctx, ready);
    expect(after.wallet.money.amount).toBe(25);
    expect(after.maxMoneyEver.amount).toBe(25);
    expect(after.vars).toEqual({ level: 2, runStartT: 150, keptLevels: 2 });
    expect(after.prestige.count).toBe(1);
    expect(after.prestige.points).toBeGreaterThan(0);
    expect(after.prestige.multiplier).toBe(1 + 0.5 * after.prestige.points);
    expect(model.prestige).toBeDefined();
  });

  it("greedy never resets on its own; reset timing belongs to the reset-cycle executor", () => {
    const run = runScenario(compile(E, short(tutorial(TUTORIALS.prestige), 1800)));
    expect(run.end.prestige.count).toBe(0);
    expect(run.actionsLog?.some((entry) => entry.actionId === PRESTIGE_RESET_ACTION_ID)).toBe(false);
  });

  it("resolves the listed reset action and runs fixed-interval cycles deterministically", () => {
    const raw = tutorial(TUTORIALS.prestige);
    const compiled = compile(E, raw);
    const adapter = resetAdapterFor(compiled);
    expect(adapter?.id).toBe("prestige.action");
    expect(adapter?.action(compiled.ctx, compiled.initial)?.id).toBe(PRESTIGE_RESET_ACTION_ID);
    const run = () => executeResetCycles({ scenario: compile(E, raw), policy: { kind: "fixed-interval", intervalSec: 900, cycles: 3 } });
    const first = run();
    const second = run();
    expect(first.artifact.appliedResets).toBe(3);
    expect(first.state.prestige.count).toBe(3);
    expect(first.state.prestige.points).toBeGreaterThan(0);
    expect(first.state.prestige.multiplier).toBe(1 + 0.25 * first.state.prestige.points);
    expect(first.state.vars.level).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(second.state)).toBe(JSON.stringify(first.state));
    expect(JSON.stringify(second.artifact)).toBe(JSON.stringify(first.artifact));
  });

  it("feeds analyzeResetPolicies, which ranks scanned intervals by realized points", () => {
    const raw = tutorial(TUTORIALS.prestige);
    const artifact = analyzeResetPolicies({
      createScenario: () => compile(E, raw),
      scan: { fromSec: 600, toSec: 1800, stepSec: 600 },
      horizonSec: 5400,
      cycleBudget: 10,
      objective: "cumulative-reset-reward",
      recovery: { metric: "pre-reset-net-worth" },
      stability: { minObservedCycles: 3, windows: [2, 3], absoluteTolerance: "0", relativeTolerance: 0.5 },
    });
    expect(artifact.candidates.map((row) => row.intervalSec)).toEqual([600, 1200, 1800]);
    expect(artifact.globalOptimum).toBe(false);
    for (const row of artifact.candidates) expect(Number(row.realizedReward)).toBeGreaterThan(0);
    expect([600, 1200, 1800]).toContain(artifact.best.intervalSec);
  });
});

describe("multi-currency", () => {
  const E = createNumberEngine();
  type V = { levels?: Record<string, number>; balances?: Record<string, string> };
  const base = {
    primary: { idleIncome: "0" },
    currencies: [{ id: "gem", cap: "10", valueInPrimary: 5 }],
    generators: [
      { id: "mine", produces: "primary", incomePerLevel: "1" },
      { id: "drill", produces: "gem", incomePerLevel: "2" },
      { id: "foundry", produces: "primary", incomePerLevel: "7", costCurrency: "gem", costBase: "4", costGrowth: 2 },
    ],
    exchanges: [{ id: "sell", from: "gem", to: "primary", rate: 10, fee: 0.2, lot: "2" }],
  };

  it("accrues secondary currencies in evolve and clamps them to the cap", () => {
    const model = createMultiCurrencyModel<number, "C">(base);
    const ctx = ctxFor<number, V>(E);
    const next = model.evolve!(ctx, stateFor<V>({ levels: { drill: 2 }, balances: { gem: "3" } }), 1);
    expect(next.vars.balances?.gem).toBe("7");
    const capped = model.evolve!(ctx, next, 1);
    expect(capped.vars.balances?.gem).toBe("10");
    expect(model.milestones!(ctx, next, capped)).toContain("multi-currency.gem.capped");
  });

  it("converts overflow and surplus automatically, after the fee", () => {
    const ctx = ctxFor<number, V>(E);
    const overflow = createMultiCurrencyModel<number, "C">({ ...base, autoConvert: [{ exchange: "sell", mode: "overflow" }] });
    const a = overflow.evolve!(ctx, stateFor<V>({ levels: { drill: 3 }, balances: { gem: "8" } }), 1);
    expect(a.vars.balances?.gem).toBe("10");
    expect(a.wallet.money.amount).toBeCloseTo(4 * 10 * 0.8, 9);
    const surplus = createMultiCurrencyModel<number, "C">({ ...base, autoConvert: [{ exchange: "sell", mode: "surplus", keep: "1" }] });
    const b = surplus.evolve!(ctx, stateFor<V>({ levels: {}, balances: { gem: "6" } }), 1);
    expect(b.vars.balances?.gem).toBe("1");
    expect(b.wallet.money.amount).toBeCloseTo(5 * 10 * 0.8, 9);
  });

  it("runs a manual exchange one lot at a time", () => {
    const model = createMultiCurrencyModel<number, "C">(base);
    const ctx = ctxFor<number, V>(E);
    const exchange = model.actions(ctx, stateFor<V>({})).find((action) => action.id === "exchange.sell")!;
    expect(exchange.canApply(ctx, stateFor<V>({ balances: { gem: "1" } }))).toBe(false);
    const after = exchange.apply(ctx, stateFor<V>({ balances: { gem: "5" } }));
    expect(after.vars.balances?.gem).toBe("3");
    expect(after.wallet.money.amount).toBeCloseTo(16, 9);
  });

  it("pays a secondary-currency purchase from the balance and quotes it in primary terms", () => {
    const model = createMultiCurrencyModel<number, "C">(base);
    const ctx = ctxFor<number, V>(E);
    const buy = model.actions(ctx, stateFor<V>({})).find((action) => action.id === "buy.foundry")!;
    expect(buy.cost(ctx, stateFor<V>({}))).toBeNull();
    expect(buy.canApply(ctx, stateFor<V>({ balances: { gem: "3" } }))).toBe(false);
    const ready = stateFor<V>({ levels: { foundry: 1 }, balances: { gem: "9" } });
    expect(buy.canApply(ctx, ready)).toBe(true);
    const [quote] = buy.bulk!(ctx, ready);
    expect(quote?.equivalentCost?.amount).toBe(8 * 5);
    expect(quote?.deltaIncomePerSec?.amount).toBe(7);
    const after = buy.apply(ctx, ready);
    expect(after.vars.balances?.gem).toBe("1");
    expect(after.vars.levels?.foundry).toBe(2);
    expect(model.income(ctx, after).amount).toBe(14);
  });

  it("values balances and invested levels in net worth", () => {
    const model = createMultiCurrencyModel<number, "C">(base);
    const ctx = ctxFor<number, V>(E);
    const worth = model.netWorth!(ctx, stateFor<V>({ levels: { foundry: 2 }, balances: { gem: "4" } }, 10)).amount;
    expect(worth).toBe(10 + 4 * 5 + (4 + 8) * 5);
  });

  it("clamps the wallet to a primary cap", () => {
    const model = createMultiCurrencyModel<number, "C">({ ...base, primary: { idleIncome: "1", cap: "50" } });
    const next = model.evolve!(ctxFor<number, V>(E), stateFor<V>({}, 80), 1);
    expect(next.wallet.money.amount).toBe(50);
  });

  it("rejects unknown references and duplicate ids", () => {
    expect(multiCurrencyParamsSchema.safeParse({ ...base, generators: [{ id: "x", produces: "ruby" }] }).success).toBe(false);
    expect(multiCurrencyParamsSchema.safeParse({ ...base, currencies: [{ id: "gem" }, { id: "gem" }] }).success).toBe(false);
    expect(multiCurrencyParamsSchema.safeParse({ ...base, currencies: [{ id: "primary" }] }).success).toBe(false);
    expect(multiCurrencyParamsSchema.safeParse({ ...base, autoConvert: [{ exchange: "nope" }] }).success).toBe(false);
    expect(multiCurrencyParamsSchema.safeParse({ ...base, exchanges: [{ id: "loop", from: "gem", to: "gem", rate: 1 }] }).success).toBe(false);
  });

  it("buys with gems in the tutorial run", () => {
    const run = runScenario(compile(E, tutorial(TUTORIALS.multiCurrency)));
    expect(run.actionsLog?.some((entry) => entry.actionId === "buy.foundry")).toBe(true);
    expect(run.actionsLog?.some((entry) => entry.actionId === "buy.drill")).toBe(true);
  });
});

describe("production-chain", () => {
  const E = createNumberEngine();
  type V = { levels?: Record<string, number>; stock?: Record<string, string> };
  const chain: ProductionChainParamsInput = {
    primary: { idleIncome: "0" },
    resources: [
      { id: "ore", valueInPrimary: 1 },
      { id: "bar", valueInPrimary: 5, cap: "4" },
    ],
    recipes: [
      { id: "mine", outputs: { ore: "1" }, timeSec: 1 },
      { id: "smelt", inputs: { ore: "2" }, outputs: { bar: "1" }, timeSec: 2, unlock: [{ recipe: "mine", level: 2 }] },
      { id: "sell", inputs: { bar: "1" }, outputs: { primary: "20" }, timeSec: 1 },
    ],
  };

  it("orders producers before consumers and rejects cycles and self-consumption", () => {
    const parsed = productionChainParamsSchema.parse(chain);
    expect(recipeOrder([parsed.recipes[2]!, parsed.recipes[1]!, parsed.recipes[0]!]).map((r) => r.id)).toEqual(["mine", "smelt", "sell"]);
    const cycle = {
      ...chain,
      recipes: [
        { id: "a", inputs: { bar: "1" }, outputs: { ore: "1" } },
        { id: "b", inputs: { ore: "1" }, outputs: { bar: "1" } },
      ],
    };
    expect(productionChainParamsSchema.safeParse(cycle).success).toBe(false);
    expect(productionChainParamsSchema.safeParse({ ...chain, recipes: [{ id: "a", inputs: { ore: "1" }, outputs: { ore: "2" } }] }).success).toBe(false);
    expect(productionChainParamsSchema.safeParse({ ...chain, recipes: [{ id: "a", outputs: { ruby: "1" } }] }).success).toBe(false);
  });

  it("runs batches producer-first in one tick, limited by inputs on hand", () => {
    const model = createProductionChainModel<number, "C">(chain);
    const ctx = ctxFor<number, V>(E);
    const next = model.evolve!(ctx, stateFor<V>({ levels: { mine: 4, smelt: 2, sell: 1 }, stock: {} }), 1);
    // mine makes 4 ore; smelt runs 1 batch per sec (2 levels / 2 s) using 2 ore; sell turns that bar into 20.
    expect(next.vars.stock).toEqual({ ore: "2", bar: "0" });
    expect(next.wallet.money.amount).toBe(20);
  });

  it("applies backpressure at an output cap", () => {
    const model = createProductionChainModel<number, "C">(chain);
    const ctx = ctxFor<number, V>(E);
    // mine adds 2 ore; smelt could run 10 batches but only one bar fits under the cap of 4.
    const next = model.evolve!(ctx, stateFor<V>({ levels: { mine: 2, smelt: 20 }, stock: { ore: "100", bar: "3" } }), 1);
    expect(next.vars.stock).toEqual({ ore: "100", bar: "4" });
  });

  it("does not run a recipe whose unlock gate no longer holds", () => {
    const model = createProductionChainModel<number, "C">(chain);
    const next = model.evolve!(ctxFor<number, V>(E), stateFor<V>({ levels: { smelt: 4 }, stock: { ore: "10" } }), 1);
    expect(next.vars.stock?.ore).toBe("10");
  });

  it("gates a build on its unlock levels", () => {
    const model = createProductionChainModel<number, "C">(chain);
    const ctx = ctxFor<number, V>(E);
    const build = model.actions(ctx, stateFor<V>({})).find((action) => action.id === "build.smelt")!;
    expect(build.canApply(ctx, stateFor<V>({ levels: { mine: 1 } }, 1e6))).toBe(false);
    expect(build.canApply(ctx, stateFor<V>({ levels: { mine: 2 } }, 1e6))).toBe(true);
    expect(model.milestones!(ctx, stateFor<V>({ levels: { mine: 1 } }), stateFor<V>({ levels: { mine: 2 } }))).toContain("production-chain.smelt.unlocked");
  });

  it("names the bottleneck: the build that adds the most steady-state value", () => {
    const starved = analyzeProductionChain(chain, { mine: 10, smelt: 1, sell: 5 });
    expect(starved.bottleneck?.recipe).toBe("smelt");
    expect(starved.recipes.find((row) => row.id === "sell")?.limitedBy).toEqual({ input: "bar" });
    expect(starved.starved).toContain("sell");
    const balanced = analyzeProductionChain(chain, { mine: 2, smelt: 2, sell: 1 });
    expect(balanced.primaryPerSec).toBe(20);
    expect(balanced.recipes.find((row) => row.id === "smelt")?.utilization).toBe(1);
    expect(analyzeProductionChain(chain, {}).recipes.find((row) => row.id === "smelt")?.limitedBy).toBe("locked");
    expect(balanced.depth).toBe(3);
  });

  it("quotes the bottleneck's marginal value to greedy", () => {
    const model = createProductionChainModel<number, "C">(chain);
    const ctx = ctxFor<number, V>(E);
    const state = stateFor<V>({ levels: { mine: 10, smelt: 1, sell: 5 } }, 1e6);
    const delta = (id: string) => model.actions(ctx, state).find((action) => action.id === `build.${id}`)!.bulk!(ctx, state)[0]!.deltaIncomePerSec!.amount;
    const analysis = analyzeProductionChain(chain, { mine: 10, smelt: 1, sell: 5 });
    expect(delta("smelt")).toBeCloseTo(analysis.bottleneck!.marginalValuePerSec, 9);
    expect(delta("smelt")).toBeGreaterThan(delta("sell"));
  });

  it("builds every stage in the tutorial run", () => {
    const run = runScenario(compile(E, tutorial(TUTORIALS.productionChain)));
    for (const id of ["mine", "smelter", "assembler", "market"]) {
      expect(run.actionsLog?.some((entry) => entry.actionId === `build.${id}`)).toBe(true);
    }
  });
});

describe("model params JSON schemas", () => {
  it("match the committed docs/schemas/models files byte for byte", () => {
    for (const [id, schema] of Object.entries(builtinModelParamsJsonSchemas())) {
      const path = resolve(import.meta.dir, `../../../../docs/schemas/models/${id}.params.v1.schema.json`);
      expect(readFileSync(path, "utf8").replace(/\r\n/g, "\n")).toBe(`${JSON.stringify(schema, null, 2)}\n`);
    }
  });
});

describe("codex follow-ups", () => {
  const E = createNumberEngine();

  it("prices a representable purchase whose unscaled geometric power overflows", () => {
    const model = createExponentialModel<number, "C">({ costBase: "1e-300", costGrowth: 2 });
    const ctx = ctxFor<number, { level?: number }>(E);
    const state = stateFor({ level: 1100 });
    const buy = model.actions(ctx, state).find((action) => action.id.startsWith("buy"))!;
    const cost = buy.cost(ctx, state)!;
    expect(Number.isFinite(cost.amount)).toBe(true);
    expect(Math.log10(cost.amount)).toBeCloseTo(-300 + 1100 * Math.log10(2), 6);
  });

  it("emits prestige.reset-available when the time gate opens on a tick boundary", () => {
    const model = createPrestigeModel<number, "C">({
      generator: { costBase: "10" },
      prestige: { requirement: "1e3", minRunSec: 100 },
    });
    const ctx = ctxFor<number, { level?: number; runStartT?: number }>(E);
    const tick = (t: number) => stateFor({ level: 10, runStartT: 0 }, 1e5, t);
    expect(model.milestones!(ctx, tick(99), tick(99))).toContain("prestige.reset-available");
    expect(model.milestones!(ctx, tick(100), tick(100))).not.toContain("prestige.reset-available");
  });

  it("caps primary proceeds of automatic conversion and keeps the overflow for later rules", () => {
    type V = { levels?: Record<string, number>; balances?: Record<string, string> };
    const model = createMultiCurrencyModel<number, "C">({
      primary: { idleIncome: "0", cap: "5" },
      currencies: [{ id: "gem", valueInPrimary: 1 }, { id: "ore", valueInPrimary: 1 }],
      generators: [{ id: "mine", produces: "primary", incomePerLevel: "1" }],
      exchanges: [
        { id: "sell", from: "gem", to: "primary", rate: 1 },
        { id: "smelt", from: "primary", to: "ore", rate: 1 },
      ],
      autoConvert: [{ exchange: "sell", mode: "surplus", keep: "0" }, { exchange: "smelt", mode: "overflow" }],
    });
    const next = model.evolve!(ctxFor<number, V>(E), stateFor<V>({ balances: { gem: "10" } }), 1);
    expect(next.wallet.money.amount).toBe(5);
    expect(next.vars.balances?.ore).toBe("5");
  });

  it("reads an omitted `constructor` balance from its configured initial amount", () => {
    type V = { levels?: Record<string, number>; balances?: Record<string, string> };
    const model = createMultiCurrencyModel<number, "C">({
      primary: { idleIncome: "0" },
      currencies: [{ id: "constructor", initial: "100", valueInPrimary: 1 }],
      generators: [{ id: "mine", produces: "primary", incomePerLevel: "1" }],
    });
    expect(model.netWorth!(ctxFor<number, V>(E), stateFor<V>({})).amount).toBe(100);
  });
});

describe("analysis correctness follow-ups", () => {
  const E = createNumberEngine();

  it("omits bulk quotes the Number engine cannot represent instead of aborting the run", () => {
    // 10 * 2^950 is representable; 100 more levels are not.
    const exponential = createExponentialModel<number, "C">({ growthRate: 1, costBase: "10", costGrowth: 2 });
    const ectx = ctxFor<number, { level?: number }>(E);
    const estate = stateFor({ level: 950 });
    const buy = exponential.actions(ectx, estate).find((action) => action.id === "buy.generator")!;
    expect(buy.bulk!(ectx, estate).map((quote) => quote.size)).toEqual([1, 10, 25]);

    type MV = { levels?: Record<string, number>; balances?: Record<string, string> };
    const multi = createMultiCurrencyModel<number, "C">({
      primary: { idleIncome: "0" },
      currencies: [{ id: "gem" }],
      generators: [{ id: "mine", produces: "primary", incomePerLevel: "1", costBase: "10", costGrowth: 2 }],
    });
    const mctx = ctxFor<number, MV>(E);
    const mstate = stateFor<MV>({ levels: { mine: 950 } });
    const mine = multi.actions(mctx, mstate).find((action) => action.id === "buy.mine")!;
    expect(mine.bulk!(mctx, mstate).map((quote) => quote.size)).toEqual([1, 10, 25]);

    type PV = { levels?: Record<string, number>; stock?: Record<string, string> };
    const chain = createProductionChainModel<number, "C">({
      primary: { idleIncome: "0" },
      recipes: [{ id: "press", outputs: { primary: "1" }, build: { base: "10", growth: 2 } }],
    });
    const pctx = ctxFor<number, PV>(E);
    const pstate = stateFor<PV>({ levels: { press: 950 } });
    const press = chain.actions(pctx, pstate).find((action) => action.id === "build.press")!;
    expect(press.bulk!(pctx, pstate).map((quote) => quote.size)).toEqual([1, 10, 25]);
  });

  it("keeps a locked recipe with levels out of the steady-state flow, as evolve does", () => {
    const chain: ProductionChainParamsInput = {
      primary: { idleIncome: "0" },
      resources: [{ id: "ore", valueInPrimary: 1 }],
      recipes: [
        { id: "mine", outputs: { ore: "1" }, timeSec: 1 },
        { id: "sell", inputs: { ore: "1" }, outputs: { primary: "20" }, timeSec: 1, unlock: [{ recipe: "mine", level: 2 }] },
      ],
    };
    const analysis = analyzeProductionChain(chain, { mine: 1, sell: 1 });
    const sell = analysis.recipes.find((row) => row.id === "sell")!;
    expect(sell.batchesPerSec).toBe(0);
    expect(sell.limitedBy).toBe("locked");
    expect(analysis.primaryPerSec).toBe(0);
    expect(analysis.resources.find((row) => row.id === "ore")!.surplusPerSec).toBe(1);
    // The next mine level opens the gate: 1 ore of surplus becomes 20 primary plus 1 ore.
    expect(analysis.recipes.find((row) => row.id === "mine")!.marginalValuePerSec).toBe(20);
  });

  it("applies the prestige multiplier to primary outputs only in a build quote, as evolve does", () => {
    type PV = { levels?: Record<string, number>; stock?: Record<string, string> };
    const model = createProductionChainModel<number, "C">({
      primary: { idleIncome: "0" },
      resources: [{ id: "ore", valueInPrimary: 3 }],
      recipes: [
        { id: "forge", inputs: { primary: "10" }, outputs: { primary: "6" }, timeSec: 1 },
        { id: "mine", outputs: { ore: "1" }, timeSec: 1 },
      ],
    });
    const ctx = ctxFor<number, PV>(E);
    const state = { ...stateFor<PV>({ levels: {} }, 1e6), prestige: { count: 1, points: 2, multiplier: 2 } };
    const delta = (id: string) => model.actions(ctx, state).find((action) => action.id === `build.${id}`)!.bulk!(ctx, state)[0]!.deltaIncomePerSec!.amount;
    // evolve: 6 primary out times 2, minus 10 primary in.
    const next = model.evolve!(ctx, { ...state, vars: { levels: { forge: 1 } } }, 1);
    expect(next.wallet.money.amount - state.wallet.money.amount).toBe(2);
    expect(delta("forge")).toBe(2);
    // A resource output is not boosted by the multiplier.
    expect(delta("mine")).toBe(3);
  });

  it("does not count levels kept through a reset toward the next reset's gain", () => {
    const params = {
      generator: { costBase: "1000", costGrowth: 1.15 },
      prestige: { requirement: "1e3", formula: { kind: "root" as const, scale: 10, exponent: 0.5 }, minRunSec: 0, starterCash: "0", keepLevels: 2 },
    };
    const rules = prestigeParamsSchema.parse(params).prestige;
    const model = createPrestigeModel<number, "C">(params);
    type V = { level?: number; runStartT?: number; keptLevels?: number };
    const ctx = ctxFor<number, V>(E);
    const reset = (state: SimState<number, "C", V>) =>
      model.actions(ctx, state).find((action) => action.id === PRESTIGE_RESET_ACTION_ID)!;
    const invested = (from: number, count: number) => (1000 * Math.pow(1.15, from) * (Math.pow(1.15, count) - 1)) / 0.15;
    // The first run counts every level it holds.
    const first = stateFor<V>({ level: 10, runStartT: 0 }, 0, 100);
    expect(model.prestige!.pointsFrom(ctx, first)).toBe(prestigePointsFor(E, rules, invested(0, 10)));
    const after = reset(first).apply(ctx, first);
    expect(after.vars.level).toBe(2);
    // The kept levels alone are worth more than the requirement, but this run has earned nothing yet.
    expect(model.prestige!.pointsFrom(ctx, after)).toBe(0);
    expect(reset(after).canApply(ctx, after)).toBe(false);
    // Levels bought after the reset count from the kept level up.
    const grown = { ...after, t: 200, vars: { ...after.vars, level: 8 } };
    expect(prestigePointsFor(E, rules, invested(2, 6))).toBeLessThan(prestigePointsFor(E, rules, invested(0, 8)));
    expect(model.prestige!.pointsFrom(ctx, grown)).toBe(prestigePointsFor(E, rules, invested(2, 6)));
    // Net worth still reports every level held.
    expect(model.netWorth!(ctx, grown).amount).toBeCloseTo(invested(0, 8), 6);
  });

  it("clamps an omitted secondary balance's initial amount to its cap", () => {
    type V = { levels?: Record<string, number>; balances?: Record<string, string> };
    const model = createMultiCurrencyModel<number, "C">({
      primary: { idleIncome: "0" },
      currencies: [{ id: "gem", initial: "100", cap: "5", valueInPrimary: 1 }],
      generators: [{ id: "mine", produces: "primary", incomePerLevel: "1", costCurrency: "gem", costBase: "10" }],
    });
    const ctx = ctxFor<number, V>(E);
    const state = stateFor<V>({});
    expect(model.netWorth!(ctx, state).amount).toBe(5);
    const buy = model.actions(ctx, state).find((action) => action.id === "buy.mine")!;
    expect(buy.canApply(ctx, state)).toBe(false);
  });
});

describe("review leftovers from #259", () => {
  const E = createNumberEngine();
  const B = createBreakInfinityEngine();

  it("accepts a positive amount below the Number range and refuses it only on the Number engine", () => {
    const exchange = { id: "sell", from: "gem", to: "primary", rate: 1, lot: "1e-1000" };
    const multi = { primary: { idleIncome: "0" }, currencies: [{ id: "gem", initial: "1" }], generators: [{ id: "mine" }], exchanges: [exchange] };
    expect(multiCurrencyParamsSchema.safeParse(multi).success).toBe(true);
    expect(prestigeParamsSchema.safeParse({ prestige: { requirement: "1e-400" } }).success).toBe(true);
    expect(exponentialParamsSchema.safeParse({ softCap: { startsAt: "1e-400" } }).success).toBe(true);
    for (const zero of ["0", "0.0", "+0e5", ".0", "0.", " 0 "]) {
      expect(multiCurrencyParamsSchema.safeParse({ ...multi, exchanges: [{ ...exchange, lot: zero }] }).success).toBe(false);
      expect(prestigeParamsSchema.safeParse({ prestige: { requirement: zero } }).success).toBe(false);
      expect(exponentialParamsSchema.safeParse({ softCap: { startsAt: zero } }).success).toBe(false);
    }

    // break_infinity reads the amounts exactly.
    type MV = { levels?: Record<string, number>; balances?: Record<string, string> };
    const model = createMultiCurrencyModel<any, "C">(multi);
    const bctx = ctxFor<any, MV>(B);
    const bstate = { ...stateFor<MV>({}), wallet: { money: { unit: { code: "C" }, amount: B.zero() }, bucket: B.zero() } } as SimState<any, "C", MV>;
    const sell = model.actions(bctx, bstate).find((action) => action.id === "exchange.sell")!;
    expect(B.toString(sell.apply(bctx, bstate).wallet.money.amount)).toBe(B.toString(B.from("1e-1000")));
    const rules = prestigeParamsSchema.parse({ prestige: { requirement: "1e-400" } }).prestige;
    expect(B.toString(prestigePointsFor(B, rules, B.from("4e-400")))).toBe("2");
    // `cmp` reads amounts within its absolute epsilon as equal; a measure below the requirement still grants nothing.
    expect(B.toString(prestigePointsFor(B, rules, B.zero()))).toBe("0");
    expect(B.toString(prestigePointsFor(B, rules, B.from("1e-800")))).toBe("0");
    expect(B.toString(prestigePointsFor(B, rules, B.from("-5e-400")))).toBe("0");
    // A soft cap below that epsilon still compresses income above it: 1e-400 * (1e-300 / 1e-400)^0.5 = 1e-350.
    const tinyCap = createExponentialModel<any, "C">({ idleIncome: "0", baseIncome: "1e-300", softCap: { kind: "pow", startsAt: "1e-400", strength: 0.5 } });
    const tinyState = { ...stateFor({ level: 1 }), prestige: { count: 0, points: B.zero(), multiplier: B.from(1) } } as SimState<any, "C", { level?: number }>;
    expect(B.absLog10(tinyCap.income(ctxFor(B), tinyState).amount)).toBeCloseTo(-350, 9);

    // The Number engine reads them as 0, so it refuses them instead of dividing by zero or trading nothing.
    expect(() => model.actions(ctxFor<number, MV>(E), stateFor<MV>({}))).toThrow(BuiltinModelRangeError);
    expect(() => prestigePointsFor(E, rules, 1)).toThrow(BuiltinModelRangeError);
    const capped = createExponentialModel<number, "C">({ softCap: { startsAt: "1e-400" } });
    expect(() => capped.income(ctxFor(E), stateFor({ level: 1 }))).toThrow(BuiltinModelRangeError);
  });

  it("floors prestige points within rounding error only, not within a fixed 1e-9", () => {
    const rules = (formula: object) => prestigeParamsSchema.parse({ prestige: { requirement: "1e6", formula } }).prestige;
    // The documented formula gives floor(0.9999999995) = 0 at the requirement.
    expect(prestigePointsFor(E, rules({ kind: "log10", scale: 0.9999999995 }), 1e6)).toBe(0);
    expect(prestigePointsFor(E, rules({ kind: "root", scale: 0.9999999995 }), 1e6)).toBe(0);
    // A ratio read through log10 still lands on the exact integer.
    const far = prestigeParamsSchema.parse({ prestige: { requirement: "9e299", formula: { kind: "root", scale: 3, exponent: 1 } } }).prestige;
    expect(prestigePointsFor(E, far, 9e299 * 5)).toBe(15);
    const huge = prestigeParamsSchema.parse({ prestige: { requirement: "1e1000000", formula: { kind: "root", scale: 1, exponent: 1 } } }).prestige;
    expect(B.toString(prestigePointsFor(B, huge, B.from("5e1000000")))).toBe("5");
    // The allowance only recovers the adjacent integer, so an exact value at a large scale gains nothing extra.
    for (const scale of [1e14, 123456789012]) {
      expect(prestigePointsFor(E, rules({ kind: "log10", scale }), 1e6)).toBe(scale);
      expect(prestigePointsFor(E, rules({ kind: "root", scale, exponent: 0.5 }), 1e6)).toBe(scale);
      expect(B.toString(prestigePointsFor(B, rules({ kind: "log10", scale }), B.from("1e6")))).toBe(B.toString(B.from(scale)));
    }
    // The ratio is read from measure / requirement, so a huge exponent adds no uncertainty at the requirement.
    const vast = (formula: object) => prestigeParamsSchema.parse({ prestige: { requirement: "1e1000000000000000", formula } }).prestige;
    expect(B.toString(prestigePointsFor(B, vast({ kind: "log10", scale: 0.5 }), B.from("1e1000000000000000")))).toBe("0");
    expect(B.toString(prestigePointsFor(B, vast({ kind: "root", scale: 0.5, exponent: 0.5 }), B.from("1e1000000000000000")))).toBe("0");
    // A finite gain past the correction cutoff is still floored.
    expect(prestigePointsFor(E, rules({ kind: "log10", scale: 1000000000000000.5 }), 1e6)).toBe(1e15);
    expect(prestigePointsFor(E, rules({ kind: "root", scale: 1000000000000000.5 }), 1e6)).toBe(1e15);
  });

  it("computes a log10 gain past the Number range in log10 space", () => {
    const rules = prestigeParamsSchema.parse({ prestige: { requirement: "1", formula: { kind: "log10", scale: 1e305 } } }).prestige;
    const gained = prestigePointsFor(B, rules, B.from("1e10000"));
    expect(B.isFinite(gained)).toBe(true);
    expect(B.absLog10(gained)).toBeCloseTo(305 + Math.log10(10001), 9);
  });

  it("ignores a zero-amount input when it orders recipes", () => {
    const parsed = productionChainParamsSchema.safeParse({
      resources: [{ id: "ore" }],
      recipes: [
        { id: "sell", inputs: { ore: "0.0e3" }, outputs: { primary: "1" } },
        { id: "mine", inputs: { ore: "0" }, outputs: { ore: "1" } },
      ],
    });
    expect(parsed.success).toBe(true);
    // A zero input adds no producer edge, so declared order stands.
    expect(recipeOrder(parsed.data!.recipes).map((recipe) => recipe.id)).toEqual(["sell", "mine"]);
    // A positive input below the Number range still consumes the resource.
    expect(() => recipeOrder([{ id: "mine", inputs: { ore: "1e-400" }, outputs: { ore: "1" } }])).toThrow("consumes its own output");
    const tiny = recipeOrder([
      { id: "sell", inputs: { ore: "1e-400" }, outputs: { primary: "1" } },
      { id: "mine", inputs: {}, outputs: { ore: "1" } },
    ]);
    expect(tiny.map((recipe) => recipe.id)).toEqual(["mine", "sell"]);
  });

  it("orders a long consumer-first chain without recursion", () => {
    const length = 50_000;
    const recipes = Array.from({ length }, (_, index) => ({
      id: `r${index}`,
      inputs: (index < length - 1 ? { [`k${index + 1}`]: "1" } : {}) as Record<string, string>,
      outputs: { [`k${index}`]: "1" } as Record<string, string>,
    }));
    const order = recipeOrder(recipes);
    expect(order[0]!.id).toBe(`r${length - 1}`);
    expect(order[length - 1]!.id).toBe("r0");
    const cycle: { id: string; inputs: Record<string, string>; outputs: Record<string, string> }[] = [
      { id: "a", inputs: { bar: "1" }, outputs: { ore: "1" } },
      { id: "b", inputs: { ore: "1" }, outputs: { bar: "1" } },
    ];
    expect(() => recipeOrder(cycle)).toThrow("recipe cycle: a -> b -> a");
  });

  it("refuses an amount the Number-domain chain analysis cannot hold", () => {
    const chain: ProductionChainParamsInput = {
      resources: [{ id: "ore", valueInPrimary: 1 }],
      recipes: [
        { id: "mine", outputs: { ore: "1e309" } },
        { id: "sell", inputs: { ore: "1" }, outputs: { primary: "1" } },
      ],
    };
    expect(() => analyzeProductionChain(chain, { mine: 1, sell: 1 })).toThrow("mine output ore");
    // A positive input that Number reads as 0 would drop its limit; an exact zero consumes nothing by contract.
    const underflow: ProductionChainParamsInput = {
      resources: [{ id: "ore", valueInPrimary: 1 }],
      recipes: [
        { id: "mine", outputs: { ore: "1" } },
        { id: "sell", inputs: { ore: "1e-400" }, outputs: { primary: "1" } },
      ],
    };
    expect(() => analyzeProductionChain(underflow, { sell: 1 })).toThrow("sell input ore");
    const zero = { ...underflow, recipes: [underflow.recipes[0]!, { ...underflow.recipes[1]!, inputs: { ore: "0.0" } }] };
    expect(analyzeProductionChain(zero, { sell: 1 }).recipes.find((row) => row.id === "sell")!.batchesPerSec).toBe(1);
  });

  it("keeps a representable soft-capped income when the intermediate power overflows", () => {
    expect(Math.log10(applySoftCap(E, 1e200, { kind: "pow", startsAt: "1e-200", strength: 1 }, 1e-200))).toBeCloseTo(200, 9);
    expect(Math.log10(applySoftCap(E, 1e200, { kind: "pow", startsAt: "1e-200", strength: 0.75 }, 1e-200))).toBeCloseTo(100, 9);
  });

  it("sums a geometric series without cancellation when growth is close to 1", () => {
    // sum_{i<n} g^i = sum_{k>=1} C(n, k) h^(k-1) with h = g - 1, which has no cancellation for small h.
    const exact = (growth: number, count: number) => {
      const h = growth - 1;
      let total = 0;
      let term = count;
      for (let k = 1; k <= count && term !== 0; k++) {
        total += term;
        term = (term * (count - k) * h) / (k + 1);
      }
      return total;
    };
    for (const [growth, count] of [[1.000000001, 10], [1.000000000001, 2], [1.000000000001, 100]] as const) {
      const got = geometricSeries(E, 1, growth, 0, count);
      expect(Math.abs(got - exact(growth, count)) / exact(growth, count)).toBeLessThan(1e-14);
    }
    // A single level is the base price exactly.
    expect(geometricSeries(E, 10, 1.000000001, 5, 1)).toBe(10 * Math.pow(1.000000001, 5));
    expect(geometricSeries(E, 10, 1.15, 3, 1)).toBe(10 * Math.pow(1.15, 3));
  });

  it("lists each model id@version once when a later factory replaces it", () => {
    const factories = builtinModelFactories();
    const replacement = { ...factories[1]! };
    const reg = createModelRegistry([...factories, replacement]);
    expect(reg.list().map((entry) => `${entry.id}@${entry.version}`)).toEqual(factories.map((factory) => `${factory.id}@${factory.version}`));
    expect(reg.get(replacement.id, replacement.version)).toBe(replacement);
  });

  it("publishes an amount pattern that accepts the padding the runtime trims", () => {
    const pattern = new RegExp((builtinModelParamsJsonSchemas().exponential as any).properties.costBase.pattern, "u");
    for (const value of [" 1", "1 ", "\t1.5e3\n"]) {
      expect(pattern.test(value)).toBe(true);
      expect(exponentialParamsSchema.safeParse({ costBase: value }).success).toBe(true);
    }
    for (const value of [" -1", "1 2", " ", ""]) {
      expect(pattern.test(value)).toBe(false);
      expect(exponentialParamsSchema.safeParse({ costBase: value }).success).toBe(false);
    }
  });
});

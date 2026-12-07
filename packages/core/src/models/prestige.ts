import { z } from "zod";
import type { Engine } from "../engine/types";
import { defineModelFactory, type ModelFactory } from "../scenario/registry";
import type { Action, Model, PrestigeSpec, SimContext, SimState } from "../sim/types";
import { createGeneratorCore, exponentialParamsSchema, type ExponentialVars } from "./exponential";
import { amountOf, finiteAmount, nonNegativeAmount, optionalObjectSchema, positiveAmount, positiveAmountOf, pow10 } from "./shared";

export const PRESTIGE_MODEL_ID = "prestige" as const;
export const PRESTIGE_RESET_ACTION_ID = "prestige.reset" as const;

const rootFormula = z.object({
  kind: z.literal("root"),
  /** Points at exactly the requirement. */
  scale: z.number().finite().positive().default(1),
  /** gained = floor(scale * (measure / requirement)^exponent). */
  exponent: z.number().finite().positive().max(1).default(0.5),
});

const log10Formula = z.object({
  kind: z.literal("log10"),
  /** gained = floor(scale * (log10(measure / requirement) + 1)). */
  scale: z.number().finite().positive().default(1),
});

export const prestigeRulesSchema = z.object({
  /** The run's net worth must reach this amount before a reset is offered. */
  requirement: positiveAmount("requirement").default("1e6"),
  formula: z.discriminatedUnion("kind", [rootFormula, log10Formula]).default({ kind: "root", scale: 1, exponent: 0.5 }),
  /** Multiplier gained per total prestige point. */
  multiplierPerPoint: z.number().finite().nonnegative().default(0.1),
  /** additive: 1 + perPoint * points. compound: (1 + perPoint)^points. */
  multiplierMode: z.enum(["additive", "compound"]).default("additive"),
  /** Seconds a run must last before its reset is offered. The scenario cooldown still applies on top. */
  minRunSec: z.number().finite().nonnegative().default(0),
  /** A reset that would gain fewer points is not offered. */
  minGain: z.number().int().positive().default(1),
  /** Wallet after a reset. */
  starterCash: nonNegativeAmount.default("0"),
  /** Generator levels kept through a reset. */
  keepLevels: z.number().int().nonnegative().default(0),
});

export const prestigeParamsSchema = z.object({
  generator: exponentialParamsSchema.default(exponentialParamsSchema.parse({})),
  prestige: prestigeRulesSchema.default(prestigeRulesSchema.parse({})),
});

export type PrestigeParams = z.output<typeof prestigeParamsSchema>;
export type PrestigeParamsInput = z.input<typeof prestigeParamsSchema>;
export type PrestigeRules = PrestigeParams["prestige"];

export const prestigeVarsSchema = z
  .object({
    level: z.number().int().nonnegative().default(0),
    /** `t` at which the current run started. Missing means the scenario start, which counts as `0`. */
    runStartT: z.number().finite().nonnegative().default(0),
    /** Levels the last reset kept. Their price was paid in an earlier run, so the next gain does not count it. */
    keptLevels: z.number().int().nonnegative().default(0),
  })
  .partial();

export type PrestigeVars = ExponentialVars & Readonly<{ runStartT?: number; keptLevels?: number }>;

export type PrestigeGainPreview<N> = Readonly<{
  /** Whether the measure has reached the requirement and the gain is at least `minGain`. Run time is not checked. */
  eligible: boolean;
  gainedPoints: N;
  nextPoints: N;
  nextMultiplier: N;
}>;

export function parsePrestigeParams(raw: unknown): PrestigeParams {
  return prestigeParamsSchema.parse(raw ?? {});
}

/** Points a reset grants at `measure` under these rules. Below the requirement it is zero. */
export function prestigePointsFor<N>(E: Engine<N>, rules: PrestigeRules, measure: N): N {
  const requirement = positiveAmountOf(E, rules.requirement, PRESTIGE_MODEL_ID, "prestige.requirement");
  if (!E.isFinite(measure) || E.cmp(measure, requirement) < 0) return E.zero();
  const measureLog10 = E.absLog10(measure);
  if (measureLog10 === Number.NEGATIVE_INFINITY) return E.zero();
  // Read the ratio from measure / requirement, so its log stays small whatever their magnitude. A Number quotient
  // past the range falls back to the difference of the two logs, whose rounding grows with their magnitude.
  const quotient = E.divN(measure, requirement);
  const quotientLog10 = E.isFinite(quotient) ? E.absLog10(quotient) : Number.NaN;
  const direct = Number.isFinite(quotientLog10);
  const signedRatioLog10 = direct ? quotientLog10 : measureLog10 - E.absLog10(requirement);
  // `cmp` reads amounts within its absolute epsilon (1e-12 by default) as equal, so a measure below a tiny
  // requirement can pass it. The sign and the ratio order them without that epsilon.
  if (E.toNumber(quotient) < 0 || signedRatioLog10 < 0) return E.zero();
  const ratioLog10 = signedRatioLog10;
  const { scale } = rules.formula;
  // At a ratio of 1 both formulas give `scale`.
  if (ratioLog10 === 0) return E.from(Math.floor(scale));
  // How far rounding can read the ratio low, in log10 units.
  const slack = 4 * Number.EPSILON * (direct ? ratioLog10 + 1 : Math.abs(measureLog10) + Math.abs(E.absLog10(requirement)) + 1);
  // Below 1e15 an integer is exact in a Number, so the floor recovers one read a few ulps low. Above it the
  // rounding is as wide as the spacing, so the value is only floored; past 2^53 every Number is an integer.
  if (rules.formula.kind === "log10") {
    const gained = scale * (ratioLog10 + 1);
    if (gained < 1e15) return E.from(floorWithin(gained, scale * (ratioLog10 + slack + 1) * (1 + 4 * Number.EPSILON)));
    if (Number.isFinite(gained)) return E.from(Math.floor(gained));
    // The product can pass Number.MAX_VALUE while a big-number engine holds the gain, so add the logs instead.
    return pow10(E, Math.log10(scale) + Math.log10(ratioLog10 + 1));
  }
  const gainLog10 = Math.log10(scale) + rules.formula.exponent * ratioLog10;
  if (gainLog10 < 15) {
    const upperLog10 = gainLog10 + rules.formula.exponent * slack;
    const upper = Math.pow(10, upperLog10) * (1 + 8 * Number.EPSILON * (Math.abs(upperLog10) + 1));
    return E.from(floorWithin(Math.pow(10, gainLog10), upper));
  }
  const gained = Math.pow(10, gainLog10);
  if (gained <= Number.MAX_SAFE_INTEGER) return E.from(Math.floor(gained));
  return pow10(E, gainLog10);
}

/**
 * floor(value), or the next integer when the largest value rounding allows (`upper`) reaches it. Only that adjacent
 * integer is recovered, an exact value is never moved, and a bound of half a unit or more (a large scale, where the
 * inputs cannot decide the floor) leaves the plain floor.
 */
function floorWithin(value: number, upper: number): number {
  const next = Math.ceil(value);
  return next > value && upper >= next && upper - value < 0.5 ? next : Math.floor(value);
}

/** The prestige multiplier for a total of `points`. */
export function prestigeMultiplierFor<N>(E: Engine<N>, rules: PrestigeRules, points: N): N {
  if (rules.multiplierMode === "additive") {
    return finiteAmount(E, E.add(E.from(1), E.mul(points, rules.multiplierPerPoint)), PRESTIGE_MODEL_ID, "multiplier");
  }
  if (rules.multiplierPerPoint === 0 || E.cmp(points, E.zero()) <= 0) return E.from(1);
  const pointsNumber = Math.pow(10, E.absLog10(points));
  return finiteAmount(E, pow10(E, pointsNumber * Math.log10(1 + rules.multiplierPerPoint)), PRESTIGE_MODEL_ID, "multiplier");
}

/**
 * What a reset at `measure` would grant from `currentPoints`. A design-time hook for tables and for checking
 * reset-policy results by hand. It does not read run time, cooldown, or engine constraints.
 */
export function previewPrestigeGain<N>(
  E: Engine<N>,
  params: PrestigeParamsInput | PrestigeParams,
  measure: N,
  currentPoints: N = E.zero(),
): PrestigeGainPreview<N> {
  const rules = prestigeParamsSchema.parse(params).prestige;
  const gainedPoints = prestigePointsFor(E, rules, measure);
  const nextPoints = E.add(currentPoints, gainedPoints);
  return {
    eligible: E.cmp(gainedPoints, E.from(rules.minGain)) >= 0,
    gainedPoints,
    nextPoints,
    nextMultiplier: prestigeMultiplierFor(E, rules, nextPoints),
  };
}

/**
 * Built-in `prestige` model: the `exponential` generator plus a first-class reset.
 *
 * The model lists one `prestige.reset` action (kind `prestige`) and a matching `Model.prestige` spec.
 * `resetAdapterFor` picks the action, so `executeResetCycles` and `analyzeResetPolicies` apply exactly one reset
 * per boundary, and the reward they read is `state.prestige.points`.
 * The action has no cost and no income quote, so `greedy` never resets on its own. Reset timing is the
 * caller's: a reset-cycle policy, `idk prestige-cycle`, a scripted strategy, or a plugin strategy.
 */
export function createPrestigeModel<N, U extends string = string>(
  params: PrestigeParamsInput = {},
): Model<N, U, PrestigeVars> {
  const parsed = prestigeParamsSchema.parse(params);
  const rules = parsed.prestige;
  const core = createGeneratorCore(PRESTIGE_MODEL_ID, parsed.generator);

  const netWorth = (ctx: SimContext<N, U, PrestigeVars>, state: SimState<N, U, PrestigeVars>): N =>
    finiteAmount(ctx.E, ctx.E.add(state.wallet.money.amount, core.investedValue(ctx.E, core.levelOf(state))), PRESTIGE_MODEL_ID, "net worth");

  const runStartOf = (state: SimState<N, U, PrestigeVars>): number => {
    const raw = Number(state.vars?.runStartT ?? 0);
    return Number.isFinite(raw) && raw >= 0 ? raw : 0;
  };

  const keptOf = (state: SimState<N, U, PrestigeVars>): number => {
    const raw = Number(state.vars?.keptLevels ?? 0);
    return Number.isInteger(raw) && raw > 0 ? Math.min(raw, core.levelOf(state)) : 0;
  };

  /** This run's net worth: the wallet plus the price of the levels bought since the last reset. */
  const runWorth = (ctx: SimContext<N, U, PrestigeVars>, state: SimState<N, U, PrestigeVars>): N => {
    const kept = keptOf(state);
    const bought = core.price(ctx.E, kept, core.levelOf(state) - kept);
    return finiteAmount(ctx.E, ctx.E.add(state.wallet.money.amount, bought), PRESTIGE_MODEL_ID, "net worth");
  };

  const gainAt = (ctx: SimContext<N, U, PrestigeVars>, state: SimState<N, U, PrestigeVars>): N =>
    prestigePointsFor(ctx.E, rules, runWorth(ctx, state));

  const ready = (ctx: SimContext<N, U, PrestigeVars>, state: SimState<N, U, PrestigeVars>): boolean => {
    if (state.t - runStartOf(state) < rules.minRunSec) return false;
    return ctx.E.cmp(gainAt(ctx, state), ctx.E.from(rules.minGain)) >= 0;
  };

  const resetState = (
    ctx: SimContext<N, U, PrestigeVars>,
    state: SimState<N, U, PrestigeVars>,
    gained: N,
  ): SimState<N, U, PrestigeVars> => {
    const E = ctx.E;
    const starter = amountOf(E, rules.starterCash, PRESTIGE_MODEL_ID, "prestige.starterCash");
    const kept = Math.min(rules.keepLevels, core.levelOf(state));
    const nextPoints = finiteAmount(E, E.add(state.prestige.points, gained), PRESTIGE_MODEL_ID, "prestige points");
    return {
      ...state,
      wallet: {
        ...state.wallet,
        money: { ...state.wallet.money, amount: starter },
        bucket: E.zero(),
      },
      maxMoneyEver: { ...state.maxMoneyEver, amount: starter },
      prestige: {
        count: Number(state.prestige.count ?? 0) + 1,
        points: nextPoints,
        multiplier: prestigeMultiplierFor(E, rules, nextPoints),
      },
      vars: {
        ...(state.vars ?? {}),
        level: kept,
        runStartT: state.t,
        keptLevels: kept,
      },
    };
  };

  const resetAction = (ctx: SimContext<N, U, PrestigeVars>): Action<N, U, PrestigeVars> => ({
    id: PRESTIGE_RESET_ACTION_ID,
    kind: "prestige",
    label: "Prestige Reset",
    canApply: (_ctx, state) => ready(ctx, state),
    cost: () => null,
    apply: (applyCtx, state) => resetState(applyCtx, state, gainAt(applyCtx, state)),
  });

  const spec: PrestigeSpec<N, U, PrestigeVars> = {
    pointsFrom: (ctx, state) => gainAt(ctx, state),
    multiplierFrom: (ctx, points) => prestigeMultiplierFor(ctx.E, rules, points),
    resetState,
  };

  return {
    id: PRESTIGE_MODEL_ID,
    version: 1,
    income: (ctx, state) => core.realizedIncome(ctx, state),
    actions: (ctx) => [core.buyAction(ctx), resetAction(ctx)],
    prestige: spec,
    netWorth: (ctx, state) => ({ unit: ctx.unit, amount: netWorth(ctx, state) }),
    analytic: (ctx, state) => (core.stochastic ? null : core.analytic(ctx, state)),
    milestones(ctx, prev, next) {
      const out = core.milestones(ctx, prev, next);
      // The step hook runs before `t` advances, so read `next` at the end of the tick; otherwise a
      // time gate that opens on a tick boundary is ready in both states and the event is lost.
      const dt = typeof ctx.stepSec === "number" && Number.isFinite(ctx.stepSec) && ctx.stepSec > 0 ? ctx.stepSec : 0;
      const nextAtEnd = dt > 0 ? { ...next, t: next.t + dt } : next;
      if (next.prestige.count === prev.prestige.count && !ready(ctx, prev) && ready(ctx, nextAtEnd)) {
        out.push("prestige.reset-available");
      }
      return out;
    },
  };
}

/** Built-in `prestige@1`. */
export function createPrestigeFactory(): ModelFactory {
  return defineModelFactory<unknown, string, PrestigeVars>({
    id: PRESTIGE_MODEL_ID,
    version: 1,
    paramsSchema: optionalObjectSchema(prestigeParamsSchema),
    varsSchema: optionalObjectSchema(prestigeVarsSchema),
    create: (raw) => createPrestigeModel(parsePrestigeParams(raw)),
  });
}

import { z } from "zod";
import type { Engine } from "../engine/types";
import { defineModelFactory, type ModelFactory } from "../scenario/registry";
import type { Action, Model, PrestigeSpec, SimContext, SimState } from "../sim/types";
import { createGeneratorCore, exponentialParamsSchema, type ExponentialVars } from "./exponential";
import {
  PRESTIGE_RESET_ACTION_ID,
  prestigeMultiplierFor,
  prestigePointsFor,
  prestigeRulesSchema,
  type PrestigeRules,
} from "./prestige";
import {
  amountOf,
  countOf,
  finiteAmount,
  geometricPower,
  growthFactor,
  maxAmount,
  nonNegativeAmount,
  optionalObjectSchema,
  positiveAmount,
  positiveAmountOf,
} from "./shared";

export const STAGE_COMBAT_MODEL_ID = "stage-combat" as const;

const stageCombatDpsSchema = z.object({
  base: positiveAmount("dps.base").default("10"),
  perLevelGrowth: growthFactor.default(1.12),
});

const stageCombatBossSchema = z.object({
  wave: z.number().int().positive().default(10),
  hpMultiplier: z.number().finite().positive().default(5),
  timerSec: z.number().finite().positive().default(30),
});

const stageCombatOnBossFailSchema = z.object({
  kind: z.literal("soft-rewind").default("soft-rewind"),
  toWave: z.number().int().positive().default(1),
});

export const stageCombatModuleSchema = z.object({
  id: z
    .string()
    .min(1)
    .regex(/^[a-zA-Z0-9_-]+$/, "module id must use only letters, digits, _ or -"),
  name: z.string().min(1).optional(),
  costBase: positiveAmount("modules[].costBase"),
  costGrowth: growthFactor.default(1.15),
  dpsBase: nonNegativeAmount.default("0"),
  dpsGrowth: growthFactor.default(1.12),
  maxLevel: z.number().int().nonnegative().optional(),
  unlockSector: z.number().int().positive().default(1),
});

export type StageCombatModule = z.output<typeof stageCombatModuleSchema>;
export type StageCombatModuleInput = z.input<typeof stageCombatModuleSchema>;

export const stageCombatTierStepSchema = z.object({
  minLevel: z.number().int().nonnegative(),
  multiplier: z.number().finite().positive(),
});

export type StageCombatTierStep = z.output<typeof stageCombatTierStepSchema>;

const stageCombatSectorSchema = z
  .object({
    wavesPerSector: z.number().int().positive().default(10),
    enemyHpBase: positiveAmount("sector.enemyHpBase").default("50"),
    enemyHpGrowth: growthFactor.default(1.22),
    rewardBase: nonNegativeAmount.default("15"),
    rewardGrowth: growthFactor.default(1.18),
    boss: stageCombatBossSchema.default(stageCombatBossSchema.parse({})),
    onBossFail: stageCombatOnBossFailSchema.default(stageCombatOnBossFailSchema.parse({})),
  })
  .superRefine((sector, ctx) => {
    if (sector.boss.wave > sector.wavesPerSector) {
      ctx.addIssue({
        code: "custom",
        path: ["boss", "wave"],
        message: `boss.wave (${sector.boss.wave}) must be <= wavesPerSector (${sector.wavesPerSector})`,
      });
    }
    if (sector.onBossFail.toWave > sector.wavesPerSector) {
      ctx.addIssue({
        code: "custom",
        path: ["onBossFail", "toWave"],
        message: `onBossFail.toWave (${sector.onBossFail.toWave}) must be <= wavesPerSector (${sector.wavesPerSector})`,
      });
    }
    const lastRewindWave = Math.max(1, sector.boss.wave - 1);
    if (sector.onBossFail.toWave > lastRewindWave) {
      ctx.addIssue({
        code: "custom",
        path: ["onBossFail", "toWave"],
        message: `onBossFail.toWave (${sector.onBossFail.toWave}) must be <= ${lastRewindWave}`,
      });
    }
  });

/**
 * Parameters of the built-in `stage-combat` model.
 *
 * Combines an `exponential` generator economy with deterministic sector/wave combat:
 * - Effective DPS scales as `dps.base * dps.perLevelGrowth^level * tierMultiplier * prestige.multiplier`.
 * - Each wave has HP `enemyHpBase * enemyHpGrowth^globalWaveIndex` (multiplied by `boss.hpMultiplier` on the boss wave).
 * - Clearing a wave grants `rewardBase * rewardGrowth^globalWaveIndex * prestige.multiplier` directly to the wallet.
 * - Failing a boss wave timer triggers a deterministic Soft Rewind to `onBossFail.toWave` within the current sector.
 */
export const stageCombatParamsSchema = z
  .object({
    economy: exponentialParamsSchema.default(exponentialParamsSchema.parse({})),
    dps: stageCombatDpsSchema.default(stageCombatDpsSchema.parse({})),
    sector: stageCombatSectorSchema.default(stageCombatSectorSchema.parse({})),
    tierMultiplier: z.number().finite().positive().default(1),
    tierMultipliers: z.array(stageCombatTierStepSchema).optional(),
    modules: z.array(stageCombatModuleSchema).optional(),
    prestige: prestigeRulesSchema.optional(),
  })
  .superRefine((params, ctx) => {
    if (params.modules) {
      const seen = new Set<string>();
      for (let i = 0; i < params.modules.length; i += 1) {
        const id = params.modules[i]!.id;
        if (seen.has(id)) {
          ctx.addIssue({
            code: "custom",
            path: ["modules", i, "id"],
            message: `duplicate module id: ${id}`,
          });
        }
        seen.add(id);
      }
    }
  });

export type StageCombatParams = z.output<typeof stageCombatParamsSchema>;
export type StageCombatParamsInput = z.input<typeof stageCombatParamsSchema>;

export const stageCombatVarsSchema = z
  .object({
    level: z.number().int().nonnegative().default(0),
    sector: z.number().int().positive().default(1),
    wave: z.number().int().positive().default(1),
    enemyHpRemaining: nonNegativeAmount.optional(),
    bossTimerRemaining: z.number().finite().nonnegative().optional(),
    bossFails: z.number().int().nonnegative().default(0),
    rewinds: z.number().int().nonnegative().default(0),
    sectorsCleared: z.number().int().nonnegative().default(0),
    wavesCleared: z.number().int().nonnegative().default(0),
    /** `t` at which the current run started. Missing means the scenario start, which counts as `0`. */
    runStartT: z.number().finite().nonnegative().default(0),
    /** Levels kept by the last prestige reset. Their price is excluded from the next run's gain measure. */
    keptLevels: z.number().int().nonnegative().default(0),
    /** Optional per-module upgrade levels when `params.modules` is configured. */
    moduleLevels: z.record(z.string(), z.number().int().nonnegative()).optional(),
  })
  .partial();

export type StageCombatVars = ExponentialVars &
  Readonly<{
    sector?: number;
    wave?: number;
    enemyHpRemaining?: string;
    bossTimerRemaining?: number;
    bossFails?: number;
    rewinds?: number;
    sectorsCleared?: number;
    wavesCleared?: number;
    runStartT?: number;
    keptLevels?: number;
    moduleLevels?: Readonly<Record<string, number>>;
  }>;

export function parseStageCombatParams(raw: unknown): StageCombatParams {
  return stageCombatParamsSchema.parse(raw ?? {});
}

/** 0-based wave index across all sectors. */
export function stageCombatGlobalWaveIndex(sector: number, wave: number, wavesPerSector: number): number {
  return safeCount((Math.max(1, sector) - 1) * wavesPerSector + (Math.max(1, wave) - 1));
}

/** Effective tier multiplier at `totalLevel`, combining scalar `tierMultiplier` with the highest reached `tierMultipliers` step. */
export function stageCombatTierMultiplier(params: StageCombatParams, totalLevel: number): number {
  let mult = params.tierMultiplier;
  const steps = params.tierMultipliers;
  if (steps && steps.length > 0) {
    let bestMin = -1;
    let bestStepMult = 1;
    for (const step of steps) {
      if (step.minLevel <= totalLevel && step.minLevel >= bestMin) {
        bestMin = step.minLevel;
        bestStepMult = step.multiplier;
      }
    }
    if (bestMin >= 0) {
      mult *= bestStepMult;
    }
  }
  return mult;
}

/** Effective DPS at `level` (plus optional `moduleLevels`) under `params` and `prestigeMultiplier`. */
export function stageCombatDps<N>(
  E: Engine<N>,
  params: StageCombatParams,
  level: number,
  prestigeMultiplier: N,
  moduleLevels?: Readonly<Record<string, number>>,
): N {
  const base = positiveAmountOf(E, params.dps.base, STAGE_COMBAT_MODEL_ID, "dps.base");
  let raw = E.mulN(base, geometricPower(E, params.dps.perLevelGrowth, Math.max(0, level)));
  let totalLevel = Math.max(0, level);
  if (params.modules && params.modules.length > 0 && moduleLevels) {
    for (const mod of params.modules) {
      const ml = countOf(moduleLevels[mod.id]);
      if (ml > 0) {
        totalLevel = safeCount(totalLevel + ml);
        const modBase = amountOf(E, mod.dpsBase, STAGE_COMBAT_MODEL_ID, `modules.${mod.id}.dpsBase`);
        if (E.absLog10(modBase) !== Number.NEGATIVE_INFINITY) {
          const modDps = E.mulN(modBase, geometricPower(E, mod.dpsGrowth, ml - 1));
          raw = E.add(raw, modDps);
        }
      }
    }
  }
  const tiered = E.mul(raw, stageCombatTierMultiplier(params, totalLevel));
  return finiteAmount(E, E.mulN(tiered, prestigeMultiplier), STAGE_COMBAT_MODEL_ID, "dps");
}

function modulePrice<N>(E: Engine<N>, mod: StageCombatModule, fromLevel: number, count: number): N {
  if (count <= 0) return E.zero();
  const base = positiveAmountOf(E, mod.costBase, STAGE_COMBAT_MODEL_ID, `modules.${mod.id}.costBase`);
  const start = E.mulN(base, geometricPower(E, mod.costGrowth, fromLevel));
  if (mod.costGrowth === 1) {
    return finiteAmount(E, E.mul(start, count), STAGE_COMBAT_MODEL_ID, `modules.${mod.id}.cost`);
  }
  const factor = E.div(E.sub(geometricPower(E, mod.costGrowth, count), E.from(1)), mod.costGrowth - 1);
  return finiteAmount(E, E.mulN(start, factor), STAGE_COMBAT_MODEL_ID, `modules.${mod.id}.cost`);
}

/** Total HP of `(sector, wave)`, including `boss.hpMultiplier` on the boss wave. */
export function stageCombatWaveHp<N>(E: Engine<N>, params: StageCombatParams, sector: number, wave: number): N {
  const idx = stageCombatGlobalWaveIndex(sector, wave, params.sector.wavesPerSector);
  const base = positiveAmountOf(E, params.sector.enemyHpBase, STAGE_COMBAT_MODEL_ID, "sector.enemyHpBase");
  const hp = E.mulN(base, geometricPower(E, params.sector.enemyHpGrowth, idx));
  const adjusted = wave === params.sector.boss.wave ? E.mul(hp, params.sector.boss.hpMultiplier) : hp;
  return finiteAmount(E, adjusted, STAGE_COMBAT_MODEL_ID, "sector.enemyHp");
}

/** Reward granted upon clearing `(sector, wave)`, scaled by `prestigeMultiplier`. */
export function stageCombatWaveReward<N>(
  E: Engine<N>,
  params: StageCombatParams,
  sector: number,
  wave: number,
  prestigeMultiplier: N,
): N {
  const idx = stageCombatGlobalWaveIndex(sector, wave, params.sector.wavesPerSector);
  const base = amountOf(E, params.sector.rewardBase, STAGE_COMBAT_MODEL_ID, "sector.rewardBase");
  const raw = E.mulN(base, geometricPower(E, params.sector.rewardGrowth, idx));
  return finiteAmount(E, E.mulN(raw, prestigeMultiplier), STAGE_COMBAT_MODEL_ID, "sector.reward");
}

const EPS = 1e-12;
const MAX_TRANSITIONS_PER_STEP = 10_000;
const MAX_SECTORS_PER_STEP = 100_000;

function safeCount(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError("stage-combat progression exceeds the safe integer range");
  }
  return value;
}

// Only compare like-sized times with a tolerance. A tiny, positive duration must still consume time.
function fits(duration: number, available: number): boolean {
  return duration <= available || duration - available <= Math.min(EPS, available * 1e-8);
}

function positiveIntOr(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? safeCount(n) : fallback;
}

function nonNegativeNumberOr(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function createStageCombatModel<N, U extends string, Vars extends StageCombatVars = StageCombatVars>(
  rawParams: StageCombatParamsInput = {},
): Model<N, U, Vars> {
  const p = parseStageCombatParams(rawParams);
  const core = createGeneratorCore(STAGE_COMBAT_MODEL_ID, p.economy);
  const prestigeRules: PrestigeRules | undefined = p.prestige;
  const modules: readonly StageCombatModule[] = p.modules ?? [];

  const moduleLevelOf = (state: SimState<N, U, Vars>, moduleId: string): number => {
    const map = (state.vars as StageCombatVars | undefined)?.moduleLevels;
    return map ? countOf(map[moduleId]) : 0;
  };

  const modulesInvestedValue = (E: Engine<N>, state: SimState<N, U, Vars>): N => {
    if (modules.length === 0) return E.zero();
    let total = E.zero();
    for (const mod of modules) {
      const ml = moduleLevelOf(state, mod.id);
      if (ml > 0) {
        total = E.add(total, modulePrice(E, mod, 0, ml));
      }
    }
    return finiteAmount(E, total, STAGE_COMBAT_MODEL_ID, "modules.investedValue");
  };

  const moduleBuyAction = (ctx: SimContext<N, U, Vars>, mod: StageCombatModule): Action<N, U, Vars> => ({
    id: `buy.${mod.id}`,
    kind: "buy",
    label: mod.name ? `Upgrade ${mod.name}` : `Upgrade ${mod.id}`,
    canApply: (_ctx, state) => {
      const sector = positiveIntOr((state.vars as StageCombatVars | undefined)?.sector, 1);
      if (sector < mod.unlockSector) return false;
      const cur = moduleLevelOf(state, mod.id);
      if (mod.maxLevel !== undefined && cur >= mod.maxLevel) return false;
      const price = modulePrice(ctx.E, mod, cur, 1);
      return ctx.E.cmp(state.wallet.money.amount, price) >= 0;
    },
    cost: (_ctx, state, bulk = 1) => {
      const sector = positiveIntOr((state.vars as StageCombatVars | undefined)?.sector, 1);
      if (sector < mod.unlockSector) return null;
      const cur = moduleLevelOf(state, mod.id);
      const n = Math.max(1, Math.floor(bulk));
      if (mod.maxLevel !== undefined && cur + n > mod.maxLevel) return null;
      return { unit: ctx.unit, amount: modulePrice(ctx.E, mod, cur, n) };
    },
    apply: (_ctx, state, bulk = 1) => {
      const cur = moduleLevelOf(state, mod.id);
      const n = Math.max(1, Math.floor(bulk));
      const prevMap = ((state.vars as StageCombatVars | undefined)?.moduleLevels ?? {}) as Record<string, number>;
      return {
        ...state,
        vars: {
          ...(state.vars ?? {}),
          moduleLevels: {
            ...prevMap,
            [mod.id]: safeCount(cur + n),
          },
        } as Vars,
      };
    },
  });

  const runStartOf = (state: SimState<N, U, Vars>): number => {
    const raw = Number((state.vars as StageCombatVars | undefined)?.runStartT ?? 0);
    return Number.isFinite(raw) && raw >= 0 ? raw : 0;
  };

  const keptOf = (state: SimState<N, U, Vars>): number => {
    const raw = Number((state.vars as StageCombatVars | undefined)?.keptLevels ?? 0);
    return Number.isInteger(raw) && raw > 0 ? Math.min(raw, core.levelOf(state)) : 0;
  };

  const runWorth = (ctx: SimContext<N, U, Vars>, state: SimState<N, U, Vars>): N => {
    const kept = keptOf(state);
    const bought = core.price(ctx.E, kept, core.levelOf(state) - kept);
    const modInvested = modulesInvestedValue(ctx.E, state);
    return finiteAmount(
      ctx.E,
      ctx.E.add(ctx.E.add(state.wallet.money.amount, bought), modInvested),
      STAGE_COMBAT_MODEL_ID,
      "netWorth",
    );
  };

  const gainAt = (ctx: SimContext<N, U, Vars>, state: SimState<N, U, Vars>, rules: PrestigeRules): N =>
    prestigePointsFor(ctx.E, rules, runWorth(ctx, state));

  const prestigeReady = (ctx: SimContext<N, U, Vars>, state: SimState<N, U, Vars>, rules: PrestigeRules): boolean => {
    if (state.t - runStartOf(state) < rules.minRunSec) return false;
    return ctx.E.cmp(gainAt(ctx, state, rules), ctx.E.from(rules.minGain)) >= 0;
  };

  const buildResetState = (
    ctx: SimContext<N, U, Vars>,
    state: SimState<N, U, Vars>,
    gained: N,
    rules: PrestigeRules,
  ): SimState<N, U, Vars> => {
    const E = ctx.E;
    const starter = amountOf(E, rules.starterCash, STAGE_COMBAT_MODEL_ID, "prestige.starterCash");
    const kept = Math.min(rules.keepLevels, core.levelOf(state));
    const nextPoints = finiteAmount(E, E.add(state.prestige.points, gained), STAGE_COMBAT_MODEL_ID, "prestige points");
    const {
      enemyHpRemaining: _hp,
      bossTimerRemaining: _timer,
      moduleLevels: _modLevels,
      ...restVars
    } = (state.vars ?? {}) as StageCombatVars;
    const nextVars: StageCombatVars = {
      ...restVars,
      level: kept,
      sector: 1,
      wave: 1,
      bossFails: 0,
      rewinds: 0,
      sectorsCleared: 0,
      wavesCleared: 0,
      runStartT: state.t,
      keptLevels: kept,
    };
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
      vars: nextVars as Vars,
    };
  };

  const resetAction = (ctx: SimContext<N, U, Vars>, rules: PrestigeRules): Action<N, U, Vars> => ({
    id: PRESTIGE_RESET_ACTION_ID,
    kind: "prestige",
    label: "Prestige Reset",
    canApply: (_ctx, state) => prestigeReady(ctx, state, rules),
    cost: () => null,
    apply: (applyCtx, state) => buildResetState(applyCtx, state, gainAt(applyCtx, state, rules), rules),
  });

  const prestigeSpec: PrestigeSpec<N, U, Vars> | undefined = prestigeRules
    ? {
        pointsFrom: (ctx, state) => gainAt(ctx, state, prestigeRules),
        multiplierFrom: (ctx, points) => prestigeMultiplierFor(ctx.E, prestigeRules, points),
        resetState: (ctx, state, gained) => buildResetState(ctx, state, gained, prestigeRules),
      }
    : undefined;

  return {
    id: STAGE_COMBAT_MODEL_ID,
    version: 1,

    income(ctx: SimContext<N, U, Vars>, state: SimState<N, U, Vars>) {
      return core.realizedIncome(ctx, state);
    },

    evolve(ctx: SimContext<N, U, Vars>, state: SimState<N, U, Vars>, dt: number): SimState<N, U, Vars> {
      if (!(dt > 0)) return state;
      const E = ctx.E;
      const rawVars = (state.vars ?? {}) as StageCombatVars;
      const level = core.levelOf(state);

      let sector = positiveIntOr(rawVars.sector, 1);
      let wave = Math.min(positiveIntOr(rawVars.wave, 1), p.sector.wavesPerSector);
      let bossFails = countOf(rawVars.bossFails);
      let rewinds = countOf(rawVars.rewinds);
      let sectorsCleared = countOf(rawVars.sectorsCleared);
      let wavesCleared = countOf(rawVars.wavesCleared);

      let hpRemaining =
        typeof rawVars.enemyHpRemaining === "string" && rawVars.enemyHpRemaining.length > 0
          ? amountOf(E, rawVars.enemyHpRemaining, STAGE_COMBAT_MODEL_ID, "vars.enemyHpRemaining")
          : stageCombatWaveHp(E, p, sector, wave);

      let bossTimer: number | undefined =
        wave === p.sector.boss.wave
          ? nonNegativeNumberOr(rawVars.bossTimerRemaining, p.sector.boss.timerSec)
          : undefined;

      const dps = stageCombatDps(E, p, level, state.prestige.multiplier, rawVars.moduleLevels);
      const dpsPositive = E.absLog10(dps) !== Number.NEGATIVE_INFINITY;
      const startSector = sector;
      const flat = p.sector.enemyHpGrowth === 1 && p.sector.rewardGrowth === 1 && p.sector.boss.hpMultiplier === 1;

      let remainingDt = dt;
      let rewardEarned = E.zero();
      let transitions = 0;

      const enterWave = (nextSector: number, nextWave: number) => {
        sector = safeCount(nextSector);
        if (sector - startSector > MAX_SECTORS_PER_STEP) {
          throw new RangeError("stage-combat produced too many sector milestones in one step. Reduce stepSec.");
        }
        wave = nextWave;
        hpRemaining = stageCombatWaveHp(E, p, sector, wave);
        bossTimer = wave === p.sector.boss.wave ? p.sector.boss.timerSec : undefined;
      };

      const advanceAfterClear = () => {
        rewardEarned = finiteAmount(
          E,
          E.add(rewardEarned, stageCombatWaveReward(E, p, sector, wave, state.prestige.multiplier)),
          STAGE_COMBAT_MODEL_ID,
          "sector.rewardTotal",
        );
        wavesCleared = safeCount(wavesCleared + 1);
        if (wave >= p.sector.wavesPerSector) {
          sectorsCleared = safeCount(sectorsCleared + 1);
          enterWave(sector + 1, 1);
        } else {
          enterWave(sector, wave + 1);
        }
      };

      while (remainingDt > 0) {
        if (transitions >= MAX_TRANSITIONS_PER_STEP) {
          throw new RangeError("stage-combat cannot finish this step within the transition limit. Reduce stepSec.");
        }
        const isBoss = wave === p.sector.boss.wave;
        const activeBossTimer = isBoss ? (bossTimer ?? p.sector.boss.timerSec) : undefined;

        if (!dpsPositive) {
          if (isBoss && activeBossTimer !== undefined) {
            if (fits(activeBossTimer, remainingDt)) {
              remainingDt = Math.max(0, remainingDt - activeBossTimer);
              bossFails = safeCount(bossFails + 1);
              rewinds = safeCount(rewinds + 1);
              enterWave(sector, p.sector.onBossFail.toWave);
              transitions += 1;
              continue;
            }
            bossTimer = Math.max(0, activeBossTimer - remainingDt);
          }
          remainingDt = 0;
          break;
        }

        const timeToKillRaw = E.absLog10(hpRemaining) === Number.NEGATIVE_INFINITY ? 0 : E.toNumber(E.divN(hpRemaining, dps));
        const timeToKill = Number.isFinite(timeToKillRaw) && timeToKillRaw >= 0 ? timeToKillRaw : Number.POSITIVE_INFINITY;

        // Batch only fresh, identical sectors. Never skip a partially damaged enemy or a running boss timer.
        if (flat && transitions > 0 && wave === 1 && timeToKill > 0 && timeToKill <= p.sector.boss.timerSec) {
          const sectorTime = timeToKill * p.sector.wavesPerSector;
          const whole = Math.floor(remainingDt / sectorTime);
          if (whole > 0) {
            const clears = safeCount(whole * p.sector.wavesPerSector);
            const reward = stageCombatWaveReward(E, p, sector, wave, state.prestige.multiplier);
            rewardEarned = finiteAmount(E, E.add(rewardEarned, E.mul(reward, clears)), STAGE_COMBAT_MODEL_ID, "sector.rewardTotal");
            wavesCleared = safeCount(wavesCleared + clears);
            sectorsCleared = safeCount(sectorsCleared + whole);
            enterWave(sector + whole, 1);
            remainingDt = Math.max(0, remainingDt - whole * sectorTime);
            transitions += 1;
            continue;
          }
        }

        if (isBoss && activeBossTimer !== undefined) {
          if (fits(timeToKill, activeBossTimer) && fits(timeToKill, remainingDt)) {
            remainingDt = Math.max(0, remainingDt - timeToKill);
            advanceAfterClear();
            transitions += 1;
            continue;
          }
          if (fits(activeBossTimer, remainingDt) && activeBossTimer < timeToKill) {
            remainingDt = Math.max(0, remainingDt - activeBossTimer);
            bossFails = safeCount(bossFails + 1);
            rewinds = safeCount(rewinds + 1);
            enterWave(sector, p.sector.onBossFail.toWave);
            transitions += 1;
            continue;
          }
          const dmg = E.mul(dps, remainingDt);
          hpRemaining = E.sub(hpRemaining, dmg);
          bossTimer = Math.max(0, activeBossTimer - remainingDt);
          remainingDt = 0;
          break;
        }

        if (fits(timeToKill, remainingDt)) {
          remainingDt = Math.max(0, remainingDt - timeToKill);
          advanceAfterClear();
          transitions += 1;
          continue;
        }

        const dmg = E.mul(dps, remainingDt);
        hpRemaining = E.sub(hpRemaining, dmg);
        remainingDt = 0;
        break;
      }

      const nextMoney =
        E.absLog10(rewardEarned) !== Number.NEGATIVE_INFINITY
          ? finiteAmount(E, E.add(state.wallet.money.amount, rewardEarned), STAGE_COMBAT_MODEL_ID, "wallet")
          : state.wallet.money.amount;
      const previousMax = state.maxMoneyEver.amount;
      const nextMax = E.cmp(previousMax, nextMoney) === 0 && E.absLog10(nextMoney) > E.absLog10(previousMax)
        ? nextMoney
        : maxAmount(E, previousMax, nextMoney);

      const nextVars: StageCombatVars = {
        ...rawVars,
        level,
        sector,
        wave,
        enemyHpRemaining: E.toString(hpRemaining),
        ...(bossTimer !== undefined ? { bossTimerRemaining: bossTimer } : { bossTimerRemaining: undefined }),
        bossFails,
        rewinds,
        sectorsCleared,
        wavesCleared,
      };

      return {
        ...state,
        wallet: {
          ...state.wallet,
          money: { unit: state.wallet.money.unit, amount: nextMoney },
        },
        maxMoneyEver: { unit: state.maxMoneyEver.unit, amount: nextMax },
        vars: nextVars as Vars,
      };
    },

    actions(ctx: SimContext<N, U, Vars>) {
      const list: Action<N, U, Vars>[] = [core.buyAction(ctx)];
      for (const mod of modules) {
        list.push(moduleBuyAction(ctx, mod));
      }
      if (prestigeRules) {
        list.push(resetAction(ctx, prestigeRules));
      }
      return list;
    },

    ...(prestigeSpec ? { prestige: prestigeSpec } : {}),

    netWorth(ctx: SimContext<N, U, Vars>, state: SimState<N, U, Vars>) {
      const invested = ctx.E.add(core.investedValue(ctx.E, core.levelOf(state)), modulesInvestedValue(ctx.E, state));
      return {
        unit: ctx.unit,
        amount: finiteAmount(ctx.E, ctx.E.add(state.wallet.money.amount, invested), STAGE_COMBAT_MODEL_ID, "netWorth"),
      };
    },

    milestones(ctx: SimContext<N, U, Vars>, prev: SimState<N, U, Vars>, next: SimState<N, U, Vars>) {
      const out = core.milestones(ctx, prev, next);
      const prevSector = positiveIntOr((prev.vars as StageCombatVars | undefined)?.sector, 1);
      const nextSector = positiveIntOr((next.vars as StageCombatVars | undefined)?.sector, 1);
      if (nextSector - prevSector > MAX_SECTORS_PER_STEP) {
        throw new RangeError("stage-combat produced too many sector milestones in one step. Reduce stepSec.");
      }
      if (nextSector > prevSector) {
        for (let s = prevSector + 1; s <= nextSector; s += 1) {
          out.push(`${STAGE_COMBAT_MODEL_ID}.sector-${s}`);
        }
      }
      const prevRewinds = countOf((prev.vars as StageCombatVars | undefined)?.rewinds);
      const nextRewinds = countOf((next.vars as StageCombatVars | undefined)?.rewinds);
      if (prevRewinds === 0 && nextRewinds > 0) {
        out.push(`${STAGE_COMBAT_MODEL_ID}.first-rewind`);
      }
      if (prestigeRules) {
        const dt = typeof ctx.stepSec === "number" && Number.isFinite(ctx.stepSec) && ctx.stepSec > 0 ? ctx.stepSec : 0;
        const nextAtEnd = dt > 0 ? { ...next, t: next.t + dt } : next;
        if (
          next.prestige.count === prev.prestige.count &&
          !prestigeReady(ctx, prev, prestigeRules) &&
          prestigeReady(ctx, nextAtEnd, prestigeRules)
        ) {
          out.push("prestige.reset-available");
        }
      }
      return out;
    },

    analytic() {
      return null;
    },
  };
}

export function createStageCombatFactory(): ModelFactory {
  return defineModelFactory({
    id: STAGE_COMBAT_MODEL_ID,
    version: 1,
    paramsSchema: optionalObjectSchema(stageCombatParamsSchema),
    varsSchema: optionalObjectSchema(stageCombatVarsSchema),
    create<N, U extends string, Vars>(params: StageCombatParams) {
      return createStageCombatModel<N, U, Vars & StageCombatVars>(params) as unknown as Model<N, U, Vars>;
    },
  });
}

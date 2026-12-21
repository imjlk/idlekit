import { describe, expect, it } from "bun:test";
import { createBreakInfinityEngine, createNumberEngine } from "../engine/breakInfinity";
import { compileScenario } from "../scenario/compile";
import { createModelRegistry } from "../scenario/registry";
import { createStrategyRegistry } from "../sim/strategy/registry";
import type { Strategy } from "../sim/strategy/types";
import type { ScenarioV1 } from "../scenario/types";
import { validateScenarioV1 } from "../scenario/validate";
import { analyzePrestigeCycle } from "../sim/analysis/prestigeCycle";
import { runScenario } from "../sim/simulator";
import { createGreedyStrategy } from "../sim/strategy/greedy";
import {
  builtinModelFactories,
  STAGE_COMBAT_MODEL_ID,
  parseStageCombatParams,
  stageCombatDps,
  stageCombatTierMultiplier,
  stageCombatWaveHp,
  type StageCombatParamsInput,
  type StageCombatVars,
} from "./index";

function makeScenario(
  params: StageCombatParamsInput,
  durationSec: number,
  initialVars: StageCombatVars = {},
): ScenarioV1 {
  return {
    schemaVersion: 1,
    unit: { code: "CRED" },
    policy: { mode: "drop" },
    model: { id: STAGE_COMBAT_MODEL_ID, version: 1, params },
    initial: { wallet: { unit: "CRED", amount: "0" }, vars: initialVars },
    clock: { stepSec: 1, durationSec },
  };
}

describe("stage-combat built-in model", () => {
  const registry = createModelRegistry(builtinModelFactories());

  it("advances waves deterministically and clears a sector when DPS beats the boss timer", () => {
    const raw = makeScenario(
      {
        economy: { idleIncome: "0", baseIncome: "0", costBase: "1000", costGrowth: 1.2 },
        dps: { base: "100", perLevelGrowth: 1.1 },
        sector: {
          wavesPerSector: 5,
          enemyHpBase: "100",
          enemyHpGrowth: 1.0,
          rewardBase: "10",
          rewardGrowth: 1.0,
          boss: { wave: 5, hpMultiplier: 3, timerSec: 10 },
          onBossFail: { kind: "soft-rewind", toWave: 3 },
        },
      },
      10,
    );
    expect(validateScenarioV1(raw, registry).ok).toBe(true);
    const compiled = compileScenario<number, string, StageCombatVars>({
      E: createNumberEngine(),
      scenario: raw,
      registry,
    });
    const run = runScenario(compiled);
    // Waves 1..4 take 1s each (4s total), Boss wave 5 has 300 HP -> 3s (7s total -> sector 2 wave 1).
    // Remaining 3s clears sector 2 waves 1..3 -> lands on sector 2 wave 4.
    expect(run.end.vars.sector).toBe(2);
    expect(run.end.vars.wave).toBe(4);
    expect(run.end.vars.sectorsCleared).toBe(1);
    expect(run.end.vars.wavesCleared).toBe(8);
    expect(run.end.vars.bossFails).toBe(0);
    expect(run.end.vars.rewinds).toBe(0);
    expect(run.end.wallet.money.amount).toBeCloseTo(80, 6);
  });

  it("triggers deterministic Soft Rewind to onBossFail.toWave when boss timer expires", () => {
    const raw = makeScenario(
      {
        economy: { idleIncome: "0", baseIncome: "0", costBase: "1e9", costGrowth: 1.2 },
        dps: { base: "10", perLevelGrowth: 1.1 },
        sector: {
          wavesPerSector: 5,
          enemyHpBase: "10",
          enemyHpGrowth: 1.0,
          rewardBase: "5",
          rewardGrowth: 1.0,
          boss: { wave: 5, hpMultiplier: 50, timerSec: 5 },
          onBossFail: { kind: "soft-rewind", toWave: 3 },
        },
      },
      10,
    );
    const compiled = compileScenario<number, string, StageCombatVars>({
      E: createNumberEngine(),
      scenario: raw,
      registry,
    });
    const run = runScenario(compiled);
    // Waves 1..4 take 1s each (4s). Wave 5 boss has 500 HP, DPS=10, timer=5s -> fails at t=9s!
    // Soft Rewind lands at wave 3 (HP=10). Remaining 1s clears wave 3 -> lands at sector 1 wave 4.
    expect(run.end.vars.sector).toBe(1);
    expect(run.end.vars.wave).toBe(4);
    expect(run.end.vars.bossFails).toBe(1);
    expect(run.end.vars.rewinds).toBe(1);
    expect(run.end.vars.sectorsCleared).toBe(0);
    expect(run.end.vars.wavesCleared).toBe(5);
  });

  it("scales DPS with tierMultiplier and replays bit-for-bit across runs", () => {
    const raw = makeScenario(
      {
        economy: { idleIncome: "5", baseIncome: "2", costBase: "10", costGrowth: 1.15 },
        dps: { base: "15", perLevelGrowth: 1.14 },
        sector: {
          wavesPerSector: 10,
          enemyHpBase: "40",
          enemyHpGrowth: 1.2,
          rewardBase: "12",
          rewardGrowth: 1.16,
          boss: { wave: 10, hpMultiplier: 4, timerSec: 20 },
          onBossFail: { kind: "soft-rewind", toWave: 7 },
        },
        tierMultiplier: 2.5,
      },
      120,
    );
    const E = createNumberEngine();
    const runA = runScenario({
      ...compileScenario<number, string, StageCombatVars>({ E, scenario: raw, registry }),
      strategy: createGreedyStrategy<number, string, StageCombatVars>({ schemaVersion: 1, objective: "minPayback" }),
    });
    const runB = runScenario({
      ...compileScenario<number, string, StageCombatVars>({ E, scenario: raw, registry }),
      strategy: createGreedyStrategy<number, string, StageCombatVars>({ schemaVersion: 1, objective: "minPayback" }),
    });
    expect(JSON.stringify(runB.end)).toBe(JSON.stringify(runA.end));
    expect(runA.end.vars.level ?? 0).toBeGreaterThan(0);
    expect(runA.end.vars.wavesCleared ?? 0).toBeGreaterThan(0);

    // Also verify breakInfinity engine compatibility.
    const bigEngine = createBreakInfinityEngine();
    const bigCompiled = compileScenario<ReturnType<typeof bigEngine.zero>, string, StageCombatVars>({ E: bigEngine, scenario: raw, registry });
    const bigRun = runScenario({
      ...bigCompiled,
      strategy: createGreedyStrategy<ReturnType<typeof bigEngine.zero>, string, StageCombatVars>({ schemaVersion: 1, objective: "minPayback" }),
    });
    expect((bigRun.end.vars as StageCombatVars).sector).toBe(runA.end.vars.sector);
    expect((bigRun.end.vars as StageCombatVars).wave).toBe(runA.end.vars.wave);
  });

  it("rejects invalid boss.wave or onBossFail.toWave bounds", () => {
    const badBoss = makeScenario({ sector: { wavesPerSector: 5, boss: { wave: 6, hpMultiplier: 4, timerSec: 20 } } }, 10);
    expect(validateScenarioV1(badBoss, registry).ok).toBe(false);

    const badRewind = makeScenario(
      { sector: { wavesPerSector: 5, boss: { wave: 5, hpMultiplier: 4, timerSec: 20 }, onBossFail: { kind: "soft-rewind", toWave: 5 } } },
      10,
    );
    expect(validateScenarioV1(badRewind, registry).ok).toBe(false);
  });

  it("exposes pure helper formulas for DPS and wave HP", () => {
    const E = createNumberEngine();
    const parsed = {
      economy: { idleIncome: "1", baseIncome: "1", growthRate: 1.07, costBase: "10", costGrowth: 1.15 },
      dps: { base: "20", perLevelGrowth: 1.1 },
      sector: {
        wavesPerSector: 5,
        enemyHpBase: "100",
        enemyHpGrowth: 1.2,
        rewardBase: "10",
        rewardGrowth: 1.1,
        boss: { wave: 5, hpMultiplier: 4, timerSec: 30 },
        onBossFail: { kind: "soft-rewind" as const, toWave: 3 },
      },
      tierMultiplier: 2,
    };
    expect(stageCombatDps(E, parsed, 2, 1.5)).toBeCloseTo(20 * 1.1 * 1.1 * 2 * 1.5, 6);
    expect(stageCombatWaveHp(E, parsed, 1, 5)).toBeCloseTo(100 * Math.pow(1.2, 4) * 4, 6);
  });

  function flatRun(durationSec: number, stepSec: number, params: StageCombatParamsInput = {}, vars: StageCombatVars = {}) {
    const scenario = makeScenario({
      economy: { idleIncome: "0", baseIncome: "0", costBase: "1000000000", costGrowth: 1.2 },
      dps: { base: "4", perLevelGrowth: 1 },
      ...params,
      sector: {
        enemyHpBase: "1", enemyHpGrowth: 1, rewardBase: "1", rewardGrowth: 1,
        boss: { hpMultiplier: 1 }, ...params.sector,
      },
    }, durationSec, vars);
    const compiled = compileScenario<number, string, StageCombatVars>({
      E: createNumberEngine(), scenario: { ...scenario, clock: { stepSec, durationSec } }, registry,
    });
    return runScenario(compiled).end;
  }

  it("preserves combat time, rewards and partial waves past the per-step transition limit", () => {
    const hour = flatRun(3600, 3600);
    expect(hour.vars.wavesCleared).toBe(14400);
    expect(hour.wallet.money.amount).toBe(14400);
    expect(hour.vars).toEqual(flatRun(3600, 60).vars);
    for (const n of [9999, 10000, 10001, 32768]) {
      const end = flatRun(1, 1, { dps: { base: String(n) } });
      expect(end.vars.wavesCleared).toBe(n);
      expect(end.wallet.money.amount).toBe(n);
    }
    const partial = flatRun(3600, 3600, {}, { enemyHpRemaining: "0.5" });
    expect(partial.vars.enemyHpRemaining).toBe("0.5");
    expect(partial.vars.wavesCleared).toBe(14400);
  });

  it("rejects unprocessed time and unsafe counters instead of returning a partial run", () => {
    expect(() => flatRun(3600, 3600, { sector: { rewardGrowth: 1.00001 } })).toThrow("transition limit");
    expect(() => flatRun(1, 1, {}, { sector: Number.MAX_SAFE_INTEGER })).toThrow("safe integer");
    expect(() => flatRun(1, 1, {}, { wavesCleared: Number.MAX_SAFE_INTEGER })).toThrow("safe integer");
    expect(() => flatRun(1, 1, { dps: { base: "2000000" } })).toThrow("milestones");
  });

  it("keeps positive DPS, partial HP and rewards below the comparison tolerance", () => {
    const end = flatRun(1, 0.5, {
      dps: { base: "1e-13" }, sector: { enemyHpBase: "1e-13", rewardBase: "1e-13" },
    });
    expect(end.vars.wavesCleared).toBe(1);
    expect(end.wallet.money.amount).toBe(1e-13);
    expect(end.maxMoneyEver.amount).toBe(1e-13);
  });

  it("only allows retrying a first-wave boss after a timeout", () => {
    const sector = { wavesPerSector: 3, boss: { wave: 1, hpMultiplier: 10, timerSec: 1 } };
    expect(flatRun(2, 1, { sector }).vars.bossFails).toBe(2);
    const skip = { ...sector, onBossFail: { toWave: 3 } };
    expect(validateScenarioV1(makeScenario({ sector: skip }, 2), registry).ok).toBe(false);
  });

  it("omits prestige action and spec when params.prestige is not configured", () => {
    const compiled = compileScenario<number, string, StageCombatVars>({
      E: createNumberEngine(),
      scenario: makeScenario({}, 60),
      registry,
    });
    expect(compiled.model.prestige).toBeUndefined();
    expect(compiled.model.actions(compiled.ctx, compiled.initial).some((a) => a.kind === "prestige")).toBe(false);
  });

  it("supports prestige reset: resets run combat state, awards points, boosts DPS, and replays deterministically", () => {
    const prestigeParams: StageCombatParamsInput = {
      economy: {
        idleIncome: "10",
        baseIncome: "5",
        growthRate: 1.1,
        costBase: "20",
        costGrowth: 1.15,
      },
      dps: { base: "15", perLevelGrowth: 1.1 },
      sector: {
        wavesPerSector: 5,
        enemyHpBase: "30",
        enemyHpGrowth: 1.2,
        rewardBase: "40",
        rewardGrowth: 1.15,
        boss: { wave: 5, hpMultiplier: 3, timerSec: 20 },
        onBossFail: { kind: "soft-rewind", toWave: 4 },
      },
      prestige: {
        requirement: "500",
        formula: { kind: "root", scale: 2, exponent: 0.5 },
        multiplierPerPoint: 0.25,
        multiplierMode: "additive",
        minRunSec: 120,
        minGain: 1,
        starterCash: "50",
        keepLevels: 2,
      },
    };

    const scenario = makeScenario(prestigeParams, 300);
    const compiled = compileScenario<number, string, StageCombatVars>({
      E: createNumberEngine(),
      scenario,
      registry,
    });
    expect(compiled.model.prestige).toBeDefined();

    const beforeReset = runScenario(compiled);
    expect(beforeReset.end.vars.wavesCleared ?? 0).toBeGreaterThan(0);

    const resetAction = compiled.model.actions(compiled.ctx, beforeReset.end).find((a) => a.kind === "prestige");
    expect(resetAction).toBeDefined();
    expect(resetAction!.id).toBe("prestige.reset");
    // Before minRunSec, reset is gated
    expect(resetAction!.canApply(compiled.ctx, compiled.initial)).toBe(false);
    // At t=300 with netWorth >= 500, reset is available
    expect(resetAction!.canApply(compiled.ctx, beforeReset.end)).toBe(true);

    const parsedParams = parseStageCombatParams(prestigeParams);
    const dpsBefore = stageCombatDps(compiled.ctx.E, parsedParams, 2, beforeReset.end.prestige.multiplier);

    const afterReset = resetAction!.apply(compiled.ctx, beforeReset.end);
    expect(afterReset.prestige.count).toBe(1);
    expect(afterReset.prestige.points).toBeGreaterThanOrEqual(2);
    expect(afterReset.prestige.multiplier).toBeGreaterThan(1);
    expect(afterReset.wallet.money.amount).toBe(50);
    expect(afterReset.vars.level).toBe(Math.min(2, beforeReset.end.vars.level ?? 0));
    expect(afterReset.vars.sector).toBe(1);
    expect(afterReset.vars.wave).toBe(1);
    expect(afterReset.vars.wavesCleared).toBe(0);
    expect(afterReset.vars.sectorsCleared).toBe(0);
    expect(afterReset.vars.bossFails).toBe(0);
    expect(afterReset.vars.rewinds).toBe(0);
    expect(afterReset.vars.enemyHpRemaining).toBeUndefined();
    expect(afterReset.vars.bossTimerRemaining).toBeUndefined();
    expect(afterReset.vars.runStartT).toBe(beforeReset.end.t);

    const dpsAfter = stageCombatDps(compiled.ctx.E, parsedParams, 2, afterReset.prestige.multiplier);
    expect(dpsAfter).toBeGreaterThan(dpsBefore);

    // Works with analyzePrestigeCycle and replays deterministically
    const cycle1 = analyzePrestigeCycle({
      scenario: compiled,
      scan: { fromSec: 60, toSec: 240, stepSec: 60 },
      horizonSec: 600,
      cycles: 3,
      objective: "pointsPerHour",
    });
    const cycle2 = analyzePrestigeCycle({
      scenario: compiled,
      scan: { fromSec: 60, toSec: 240, stepSec: 60 },
      horizonSec: 600,
      cycles: 3,
      objective: "pointsPerHour",
    });
    expect(cycle1.diagnostic.code).toBe("OK");
    expect(cycle1.best.intervalSec).toBeGreaterThanOrEqual(120);
    expect(Number(cycle1.best.pointsPerHour)).toBeGreaterThan(0);
    expect(cycle1).toEqual(cycle2);
  });

  it("supports multi-module upgrades, unlockSector gating, tierMultipliers step jumps, and prestige reset cleanup", () => {
    const params: StageCombatParamsInput = {
      economy: {
        idleIncome: "50",
        baseIncome: "0",
        costBase: "100000",
        costGrowth: 1.2,
      },
      dps: { base: "5", perLevelGrowth: 1 },
      sector: {
        wavesPerSector: 2,
        enemyHpBase: "20",
        enemyHpGrowth: 1.1,
        rewardBase: "100",
        rewardGrowth: 1.1,
        boss: { wave: 2, hpMultiplier: 2, timerSec: 30 },
        onBossFail: { kind: "soft-rewind", toWave: 1 },
      },
      tierMultiplier: 1.5,
      tierMultipliers: [
        { minLevel: 2, multiplier: 2 },
        { minLevel: 5, multiplier: 4 },
      ],
      modules: [
        { id: "railgun", name: "Main Railgun", costBase: "20", costGrowth: 1.2, dpsBase: "10", dpsGrowth: 1.25, maxLevel: 10 },
        { id: "drone", name: "Drone Bay", costBase: "30", costGrowth: 1.2, dpsBase: "25", dpsGrowth: 1.3, unlockSector: 2 },
      ],
      prestige: {
        requirement: "200",
        formula: { kind: "root", scale: 1, exponent: 0.5 },
        multiplierPerPoint: 0.5,
        minRunSec: 10,
        minGain: 1,
        starterCash: "10",
        keepLevels: 0,
      },
    };

    const parsed = parseStageCombatParams(params);
    expect(stageCombatTierMultiplier(parsed, 0)).toBe(1.5);
    expect(stageCombatTierMultiplier(parsed, 2)).toBe(3);
    expect(stageCombatTierMultiplier(parsed, 5)).toBe(6);

    const E = createNumberEngine();
    // level 0, railgun 2 => totalLevel = 2 => tierMult = 1.5 * 2 = 3; raw = 5 + 10 * 1.25 = 17.5; dps = 52.5
    expect(stageCombatDps(E, parsed, 0, 1, { railgun: 2 })).toBeCloseTo(52.5, 6);

    // Duplicate module id rejected
    expect(
      validateScenarioV1(
        makeScenario(
          {
            modules: [
              { id: "dup", costBase: "10" },
              { id: "dup", costBase: "20" },
            ],
          },
          60,
        ),
        registry,
      ).ok,
    ).toBe(false);

    const strategyRegistry = createStrategyRegistry([
      {
        id: "buy-modules",
        create: <N, U extends string, Vars>(): Strategy<N, U, Vars> => ({
          id: "buy-modules",
          decide: (ctx, model, state) => {
            const list = model.actions(ctx, state);
            for (const id of ["buy.drone", "buy.railgun"]) {
              const act = list.find((a) => a.id === id);
              if (act && act.canApply(ctx, state)) return [{ action: act, bulkSize: 1 }];
            }
            return [];
          },
        }),
      },
    ]);
    const scenario = {
      ...makeScenario(params, 60),
      strategy: { id: "buy-modules" },
    };
    const compiled = compileScenario<number, string, StageCombatVars>({
      E,
      scenario,
      registry,
      strategyRegistry,
    });
    const actions = compiled.model.actions(compiled.ctx, compiled.initial);
    const droneAction = actions.find((a) => a.id === "buy.drone")!;
    const railgunAction = actions.find((a) => a.id === "buy.railgun")!;
    expect(droneAction).toBeDefined();
    expect(railgunAction).toBeDefined();
    // At sector 1, drone is locked (unlockSector: 2)
    expect(droneAction.canApply(compiled.ctx, compiled.initial)).toBe(false);

    const run1 = runScenario(compiled);
    const run2 = runScenario(compiled);
    expect(run1.end).toEqual(run2.end);
    expect(run1.end.vars.moduleLevels?.railgun ?? 0).toBeGreaterThan(0);
    expect(run1.end.vars.sector ?? 1).toBeGreaterThanOrEqual(2);
    expect(run1.end.vars.moduleLevels?.drone ?? 0).toBeGreaterThan(0);

    // Prestige reset clears moduleLevels cleanly and awards points
    const resetAction = compiled.model.actions(compiled.ctx, run1.end).find((a) => a.kind === "prestige")!;
    expect(resetAction.canApply(compiled.ctx, run1.end)).toBe(true);
    const afterReset = resetAction.apply(compiled.ctx, run1.end);
    expect(afterReset.prestige.count).toBe(1);
    expect(afterReset.vars.moduleLevels).toBeUndefined();
    expect(afterReset.vars.sector).toBe(1);
  });
});

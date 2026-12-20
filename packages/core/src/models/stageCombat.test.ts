import { describe, expect, it } from "bun:test";
import { createBreakInfinityEngine, createNumberEngine } from "../engine/breakInfinity";
import { compileScenario } from "../scenario/compile";
import { createModelRegistry } from "../scenario/registry";
import type { ScenarioV1 } from "../scenario/types";
import { validateScenarioV1 } from "../scenario/validate";
import { runScenario } from "../sim/simulator";
import { createGreedyStrategy } from "../sim/strategy/greedy";
import {
  builtinModelFactories,
  STAGE_COMBAT_MODEL_ID,
  stageCombatDps,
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
});

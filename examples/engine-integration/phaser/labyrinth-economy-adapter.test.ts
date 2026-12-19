import { describe, expect, it } from "bun:test";
import params from "./labyrinth.engine-params.json" with { type: "json" };
import scenario from "../../genres/labyrinth-defense-v1.json" with { type: "json" };
import {
  coreGainFor,
  coreMultiplier,
  EngineParamsError,
  investedSoul,
  loadLabyrinthConfig,
  previewTimeRewind,
  productionPerSec,
  skeletonBulkCost,
  skeletonCost,
  soulPerSec,
  waveProfile,
  type EngineParamsDocument,
} from "./labyrinth-economy-adapter";
import { LabyrinthEconomyBridge, runDemo } from "./index";

const doc = params as EngineParamsDocument;
const config = loadLabyrinthConfig(doc);
const gen = scenario.model.params.generator;
const rules = scenario.model.params.prestige;

describe("labyrinth engine-params adapter", () => {
  it("reads the same numbers the scenario declares", () => {
    expect(doc.source?.scenarioId).toBe(scenario.meta.id);
    expect(config.generator.costBase).toBe(Number(gen.costBase));
    expect(config.generator.costGrowth).toBe(gen.costGrowth);
    expect(config.generator.growthRate).toBe(gen.growthRate);
    expect(config.generator.idleIncome).toBe(Number(gen.idleIncome));
    expect(config.generator.baseIncome).toBe(Number(gen.baseIncome));
    expect(config.generator.maxLevel).toBe(gen.maxLevel);
    expect(config.generator.softCap?.startsAt).toBe(Number(gen.softCap.startsAt));
    expect(config.generator.drops.map((d) => d.id)).toEqual(gen.stochastic.drops.map((d) => d.id));
    expect(config.generator.events.map((e) => e.id)).toEqual(gen.stochastic.events.map((e) => e.id));
    expect(config.prestige.requirement).toBe(Number(rules.requirement));
    expect(config.prestige.multiplierPerPoint).toBe(rules.multiplierPerPoint);
    expect(config.prestige.keepLevels).toBe(rules.keepLevels);
    expect(config.initialSoul).toBe(Number(scenario.initial.wallet.amount));
  });

  it("prices skeleton levels on the cost curve", () => {
    expect(skeletonCost(config, 0)).toBeCloseTo(18, 9);
    expect(skeletonCost(config, 1)).toBeCloseTo(18 * 1.132, 9);
    expect(skeletonCost(config, 10)).toBeCloseTo(18 * 1.132 ** 10, 6);
    let sum = 0;
    for (let i = 0; i < 7; i++) sum += skeletonCost(config, i);
    expect(skeletonBulkCost(config, 0, 7)).toBeCloseTo(sum, 6);
    expect(investedSoul(config, 7)).toBeCloseTo(sum, 6);
  });

  it("computes production with the soft cap and the CORE multiplier", () => {
    // Level 0 produces idleIncome only.
    expect(productionPerSec(config, 0)).toBeCloseTo(3, 9);
    // Level L: idle + base * (g^L - 1) / (g - 1), below the soft cap.
    const raw5 = 3 + 4 * (1.072 ** 5 - 1) / 0.072;
    expect(productionPerSec(config, 5)).toBeCloseTo(raw5, 6);
    // Above the Bedrock Seal: startsAt * (raw / startsAt)^strength.
    let level = 0;
    let raw = 3;
    while (raw <= 6e4 && level < 300) {
      level += 1;
      raw = 3 + 4 * (1.072 ** level - 1) / 0.072;
    }
    expect(productionPerSec(config, level)).toBeCloseTo(6e4 * (raw / 6e4) ** 0.64, 4);
    expect(coreMultiplier(config, 0)).toBe(1);
    expect(coreMultiplier(config, 10)).toBeCloseTo(2.6, 9);
    expect(soulPerSec(config, 5, 10)).toBeCloseTo(raw5 * 2.6, 6);
  });

  it("gates the Time Rewind by run time, requirement, and minGain", () => {
    const base = { soul: 0, level: 0, keptLevels: 0, corePoints: 0 };
    expect(coreGainFor(config, 29999)).toBe(0);
    expect(coreGainFor(config, 3e4)).toBe(1);
    expect(coreGainFor(config, 3e4 * 4 ** (1 / 0.55))).toBe(4);
    const early = previewTimeRewind(config, { ...base, runSec: 100, soul: 1e6 });
    expect(early.ready).toBe(false);
    expect(early.waitSec).toBe(500);
    const poor = previewTimeRewind(config, { ...base, runSec: 700, soul: 3.5e4 });
    expect(poor.gainedCore).toBe(1);
    expect(poor.ready).toBe(false);
    const ready = previewTimeRewind(config, { ...base, runSec: 700, soul: 1e6 });
    expect(ready.ready).toBe(true);
    expect(ready.nextMultiplier).toBeCloseTo(1 + 0.16 * ready.gainedCore, 9);
  });

  it("scales enemy waves by floor and wave", () => {
    expect(waveProfile(1, 1).enemyHpMultiplier).toBe(1);
    expect(waveProfile(2, 1).enemyHpMultiplier).toBeCloseTo(1.42, 9);
    expect(waveProfile(1, 5).isBossWave).toBe(true);
    expect(waveProfile(3, 3).soulRewardMultiplier).toBeCloseTo(1.32 ** 2 * 1.28, 9);
  });

  it("rejects exports of other models", () => {
    expect(() => loadLabyrinthConfig({ ...doc, model: { id: "linear", version: 1 } })).toThrow(EngineParamsError);
  });

  it("runs the scene bridge loop and takes Time Rewinds", () => {
    const bridge = new LabyrinthEconomyBridge(doc);
    bridge.update(0, 1000);
    expect(bridge.runState.soul).toBeCloseTo(120 + 3, 6);
    const lines = runDemo(1800);
    expect(lines).toHaveLength(30);
    expect(lines[9]).toContain("CORE 16");
    expect(bridge.snapshot().soul).toContain("SOUL");
  });
});

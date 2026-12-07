import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { resolve } from "path";
import { createTempDir, readJson, removePath, runCli, runCliFailure, runCliJson } from "../testkit/bun";
import { createGenreScenario, GENRE_PRESET_INFO, GENRE_PRESETS } from "./genres";

type Params = Record<string, any>;

/**
 * Purchases a capped currency can never afford. A level costs `base * growth^level`, so a line paid in a capped
 * currency needs a `maxLevel` whose last price fits under the cap; otherwise progression on it stalls for good.
 */
function capWalls(model: { id: string; params: Params }): string[] {
  const walls: string[] = [];
  const check = (line: string, currency: string, cap: unknown, base: unknown, growth: unknown, maxLevel: unknown) => {
    if (cap === undefined) return;
    if (typeof maxLevel !== "number") {
      walls.push(`${line}: paid in capped ${currency} (cap ${cap}) without maxLevel`);
      return;
    }
    const last = Number(base) * Number(growth) ** (maxLevel - 1);
    if (!(last <= Number(cap))) walls.push(`${line}: level ${maxLevel} costs ${last} ${currency}, above cap ${cap}`);
  };
  if (model.id === "multi-currency") {
    const caps = new Map<string, unknown>(model.params.currencies.map((c: Params) => [c.id, c.cap]));
    caps.set("primary", model.params.primary?.cap);
    for (const g of model.params.generators) check(g.id, g.costCurrency, caps.get(g.costCurrency), g.costBase, g.costGrowth, g.maxLevel);
  }
  if (model.id === "production-chain") {
    const caps = new Map<string, unknown>(model.params.resources.map((r: Params) => [r.id, r.cap]));
    caps.set("primary", model.params.primary?.cap);
    for (const r of model.params.recipes) {
      check(r.id, r.build.currency, caps.get(r.build.currency), r.build.base, r.build.growth, r.maxLevel);
      for (const [input, amount] of Object.entries(r.inputs ?? {})) {
        const cap = caps.get(input);
        if (cap !== undefined && Number(amount) > Number(cap)) walls.push(`${r.id}: needs ${amount} ${input} per cycle, above cap ${cap}`);
      }
    }
  }
  return walls;
}

let dir = "";

beforeAll(async () => {
  dir = await createTempDir("idk-genres");
});

afterAll(async () => {
  await removePath(dir);
});

describe("genre presets", () => {
  it("offers at least four genres on the built-in models", () => {
    expect(GENRE_PRESETS.length).toBeGreaterThanOrEqual(4);
    for (const preset of GENRE_PRESETS) expect(GENRE_PRESET_INFO[preset].id).toBe(preset);
  });

  it("detects a capped-currency wall", () => {
    expect(capWalls({
      id: "multi-currency",
      params: {
        currencies: [{ id: "gold", cap: "50" }],
        generators: [{ id: "bank", costCurrency: "gold", costBase: "8", costGrowth: 1.3 }],
      },
    })).toEqual(["bank: paid in capped gold (cap 50) without maxLevel"]);
  });

  for (const preset of GENRE_PRESETS) {
    it(`${preset}: every purchase line fits under its currency cap`, () => {
      const scenario = createGenreScenario(preset) as { model: { id: string; params: Params } };
      expect(capWalls(scenario.model)).toEqual([]);
    });
  }

  it("tycoon: a run reaches the top bank level instead of stalling under the gold cap", async () => {
    const path = resolve(dir, "tycoon-wall.json");
    runCli(["init", "scenario", "--preset", "tycoon", "--out", path]);
    const state = resolve(dir, "tycoon-wall.state.json");
    runCliJson(["simulate", path, "--format", "json", "--state-out", state]);
    const saved = await readJson<{ vars: { levels: Record<string, number> } }>(state);
    const scenario = createGenreScenario("tycoon") as { model: { params: Params } };
    const bank = scenario.model.params.generators.find((g: Params) => g.id === "bank");
    expect(saved.vars.levels.bank).toBe(bank.maxLevel);
  });

  // Five CLI runs per preset; crafting took 67s on the Windows runner against the 90s default.
  for (const preset of GENRE_PRESETS) {
    it(`${preset}: init → validate → simulate → experience → evaluate`, async () => {
      const path = resolve(dir, `${preset}.json`);
      const init = runCli(["init", "scenario", "--preset", preset, "--out", path]);
      expect(init.stdout).toContain(`Wrote genre scenario template (${preset})`);
      const scenario = await readJson<{ model: { id: string }; meta: { tags: string[] } }>(path);
      expect(scenario.model.id).toBe(GENRE_PRESET_INFO[preset].model);
      expect(scenario.meta.tags).toContain(preset);

      expect(runCli(["validate", path]).stdout).toContain("OK:");
      // Only the stochastic genres vary between draws; one draw keeps the deterministic ones fast.
      const draws = preset === "cookie-clicker" || preset === "session-arcade" ? "2" : "1";

      const simulated = runCliJson(["simulate", path, "--format", "json"]);
      expect(Number(simulated.endNetWorth)).toBeGreaterThan(0);
      if (preset === "prestige-heavy") expect(simulated.prestige.count).toBeGreaterThan(1);

      const experience = runCliJson(["experience", path, "--days", "1", "--draws", draws, "--format", "json"]);
      expect(experience.perceived.visibleChangeCount).toBeGreaterThan(0);

      const evaluated = runCliJson(["evaluate", path, "--days", "1", "--draws", draws, "--horizons", "30m,2h", "--format", "json"]);
      expect(evaluated.ok).toBe(true);
      expect(evaluated.ltv).toBeDefined();
    }, 180000);
  }

  it("rejects --wizard and a non-intro track with a genre preset", () => {
    const path = resolve(dir, "rejected.json");
    const wizard = runCliFailure(["init", "scenario", "--preset", "tycoon", "--wizard", "true", "--out", path]);
    expect(wizard.stderr + wizard.stdout).toContain("--wizard does not support the genre preset");
    const track = runCliFailure(["init", "scenario", "--preset", "tycoon", "--track", "personal", "--out", path]);
    expect(track.stderr + track.stdout).toContain("supports only --track intro");
  });
});

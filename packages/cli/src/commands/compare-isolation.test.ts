import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { resolve } from "path";
import { createTempDir, readText, removePath, runCli, runCliFailure, runCliJson, writeText } from "../testkit/bun";

const MILESTONE = "action.buy.generator.firstApplied";

const FIRST_CALL_PLUGIN = `export const strategies = [{
  id: "plugin.first-call",
  create: () => {
    let called = false;
    return {
      id: "plugin.first-call",
      decide(ctx, model, state) {
        if (called) return [];
        called = true;
        const action = model.actions(ctx, state).find((candidate) => candidate.id === "buy.generator");
        return action ? [{ action, bulkSize: 25 }] : [];
      },
    };
  },
}];
export const models = [{
  id: "plugin.first-buy", version: 1,
  create: () => {
    let bought = false;
    return {
      id: "plugin.first-buy", version: 1,
      income: (ctx) => ({ unit: ctx.unit, amount: ctx.E.from(1) }),
      actions: () => bought ? [] : [{
        id: "buy.generator", kind: "buy", canApply: () => true, cost: () => null,
        bulk: () => [{ size: 25, cost: null }],
        apply: (_ctx, state) => {
          bought = true;
          return { ...state, vars: { ...state.vars, owned: state.vars.owned + 1 } };
        },
      }],
    };
  },
}];
`;

describe("compare run isolation", () => {
  let dir = "";
  let scriptedPath = "";
  let pluginStrategyPath = "";
  let pluginModelPath = "";
  let pluginFlags: string[] = [];

  beforeAll(async () => {
    dir = await createTempDir("idlekit-compare-isolation");
    const scenario = JSON.parse(await readText("../../examples/tutorials/01-cafe-baseline.json"));
    scenario.initial.wallet.amount = "10000";
    scenario.clock = { stepSec: 1, durationSec: 10 };
    scenario.strategy = {
      id: "scripted",
      params: { schemaVersion: 1, program: [{ actionId: "buy.generator", bulkSize: 25 }], loop: false },
    };
    scriptedPath = resolve(dir, "scripted-once.json");
    await writeText(scriptedPath, JSON.stringify(scenario));
    const pluginPath = resolve(dir, "first-call.mjs");
    await writeText(pluginPath, FIRST_CALL_PLUGIN);
    pluginFlags = ["--plugin", pluginPath, "--allow-plugin", "true"];
    pluginStrategyPath = resolve(dir, "plugin-strategy.json");
    await writeText(pluginStrategyPath, JSON.stringify({ ...scenario, strategy: { id: "plugin.first-call" } }));
    pluginModelPath = resolve(dir, "plugin-model.json");
    await writeText(pluginModelPath, JSON.stringify({ ...scenario, model: { id: "plugin.first-buy", version: 1 } }));
  });

  afterAll(async () => {
    await removePath(dir);
  });

  function designArgs(path: string, draws: number): string[] {
    return [
      "compare", path, path, "--metric", "timeToMilestone", "--milestone-key", MILESTONE,
      "--session-pattern", "offline-heavy", "--days", "1", "--draws", String(draws), "--seed", "1", "--format", "json",
    ];
  }

  for (const draws of [1, 3]) {
    it(`starts the scripted design measurement fresh with ${draws} draw(s)`, () => {
      const output = runCliJson(designArgs(scriptedPath, draws));
      expect(output.measured.a.timeToMilestone).toBe(0);
      expect(output.measured.b.timeToMilestone).toBe(0);
    });
  }

  it("starts the ETA run fresh after the economy run consumed the script", () => {
    const output = runCliJson([
      "compare", scriptedPath, scriptedPath, "--metric", "etaToTargetWorth", "--target-worth", "20000",
      "--max-duration", "600", "--seed", "1", "--format", "json",
    ]);
    expect(output.measured.a.etaToTargetWorth).not.toBe("unreachable");
    expect(output.detail.aScore).toBeLessThan(600);
    expect(output.detail.bScore).toBeLessThan(600);
  });

  for (const source of ["strategy", "model"] as const) {
    it(`builds a fresh closure-stateful plugin ${source} for every stage and draw`, () => {
      const path = source === "strategy" ? pluginStrategyPath : pluginModelPath;
      const output = runCliJson([...designArgs(path, 3), ...pluginFlags]);
      expect(output.measured.a.timeToMilestone).toBe(0);
      expect(output.measured.b.timeToMilestone).toBe(0);
    });
  }

  it("keeps each design bundle metric independent of earlier metrics", () => {
    const output = runCliJson([
      "compare", pluginStrategyPath, pluginStrategyPath, ...pluginFlags, "--bundle", "design",
      "--milestone-key", MILESTONE, "--session-pattern", "offline-heavy", "--days", "1", "--draws", "3",
      "--seed", "1", "--format", "json",
    ]);
    const milestone = output.results.find((result: any) => result.metric === "timeToMilestone");
    expect(milestone.measured.a.timeToMilestone).toBe(0);
    expect(milestone.measured.b.timeToMilestone).toBe(0);
  });

  it("reports the draw aggregation used for visible progression and reward gaps", async () => {
    const pluginPath = resolve(dir, "seeded-income.mjs");
    await writeText(pluginPath, `export const models = [{
      id: "plugin.seeded-income", version: 1,
      create: () => ({
        id: "plugin.seeded-income", version: 1,
        income: (ctx) => ({ unit: ctx.unit, amount: ctx.E.from(ctx.seed === 1 ? 0 : 1) }),
        actions: () => [],
      }),
    }];`);
    const input = JSON.parse(await readText(scriptedPath));
    input.model = { id: "plugin.seeded-income", version: 1 };
    input.strategy = { id: "greedy" };
    const path = resolve(dir, "seeded-income.json");
    await writeText(path, JSON.stringify(input));
    const base = ["compare", path, path, "--plugin", pluginPath, "--allow-plugin", "true",
      "--session-pattern", "offline-heavy", "--days", "1", "--seed", "1", "--format", "json"];
    for (const metric of ["visibleChangesPerMinute", "maxNoRewardGapSec"]) {
      const single = runCliJson([...base, "--metric", metric, "--draws", "1"]);
      const aggregate = runCliJson([...base, "--metric", metric, "--draws", "3"]);
      if (metric === "visibleChangesPerMinute") {
        expect(single.measured.a[metric]).toBe(0);
        expect(aggregate.measured.a[metric]).toBeGreaterThan(0);
      } else {
        expect(aggregate.measured.a[metric]).toBeLessThan(single.measured.a[metric]);
      }
      expect(aggregate.measured.a[metric]).toBe(aggregate.detail.aScore);
      expect(aggregate.measured.b[metric]).toBe(aggregate.detail.bScore);
    }
  });

  it("reports unequal elapsed time without recommending the longer run", async () => {
    const input = JSON.parse(await readText(scriptedPath));
    input.clock.durationSec = 20;
    const longerPath = resolve(dir, "longer.json");
    await writeText(longerPath, JSON.stringify(input));
    const args = ["compare", scriptedPath, longerPath];
    const chart = resolve(dir, "different-durations.chart.json");
    const json = runCliJson([...args, "--metric", "endNetWorth", "--chart-data-out", chart]);
    expect(json.better).toBe("undetermined");
    expect(json.detail.measuredBetter).toBe("b");
    // Insights do not name a winner for the withheld ranking either.
    expect(json.insights.summary).toStartWith("Measured comparison winner: undetermined");
    expect(json.insights.drivers.map((driver: { key: string }) => driver.key)).not.toContain("endNetWorth");
    expect(json._meta.comparisonWarnings).toEqual([{
      code: "economy-duration", metrics: ["endNetWorth"], message: expect.stringContaining("A: 10s, B: 20s"),
    }]);
    expect(JSON.parse(await readText(chart)).compare.kpis[0].better).toBe("undetermined");
    const report = runCli([...args, "--bundle", "economy", "--format", "md"]).stdout;
    expect(report).toContain("different elapsed durations");
    expect(report).toContain("A: 10s, B: 20s");
    expect(report).toContain("## Choosing between scenarios");
    expect(report).toContain("matching horizons, initial states, session patterns, and seed policies");
    expect(report).not.toMatch(/Move toward B|Keep A|preferred on the selected decisive metrics|Rerun the leading side/);
    expect(report).toContain("--duration");
    const matched = runCliJson([...args, "--duration", "10"]);
    expect(matched.better).toBe("tie");
    expect(matched._meta.comparisonWarnings).toBeUndefined();
    const review = runCli(["review", ...args, "--duration", "10"]).stdout;
    expect(review).toContain("## Changed scenario settings");
    expect(review).toContain("| ` /clock/durationSec ` | ` 10 ` | ` 20 ` |");
    expect(review).toContain("before command-line overrides");
  });

  it("flags currency differences only for metrics that compare monetary amounts", async () => {
    const input = JSON.parse(await readText(scriptedPath));
    input.unit.code = "GEM";
    input.initial.wallet.unit = "GEM";
    const path = resolve(dir, "gems.json");
    await writeText(path, JSON.stringify(input));
    const args = ["compare", scriptedPath, path];
    const chart = resolve(dir, "different-units.chart.json");
    const bundle = runCliJson([...args, "--bundle", "economy", "--chart-data-out", chart]);
    expect(bundle._meta.comparisonWarnings).toEqual([{
      code: "currency-unit", metrics: ["endMoney", "endNetWorth"], message: expect.stringContaining("GEM"),
    }]);
    const kpis = JSON.parse(await readText(chart)).compare.kpis;
    expect(kpis.map((row: { better: string }) => row.better)).toEqual(["undetermined", "undetermined", "tie"]);
    // JSON, Markdown, and the chart rank the same way.
    expect(bundle.results.map((row: { better: string }) => row.better)).toEqual(["undetermined", "undetermined", "tie"]);
    expect(bundle.summary.winners).toEqual({ a: 0, b: 0, tie: 1, undetermined: 2 });
    const report = runCli([...args, "--bundle", "economy", "--format", "md"]).stdout;
    expect(report.match(/\| undetermined \|$/gm)).toHaveLength(2);
    expect(report.match(/\| tie \|$/gm)).toHaveLength(1);
    const eta = runCliJson([...args, "--metric", "etaToTargetWorth", "--target-worth", "20000", "--max-duration", "20"]);
    expect(eta._meta.comparisonWarnings[0].metrics).toEqual(["etaToTargetWorth"]);
    expect(runCliJson([...args, "--metric", "droppedRate"])._meta.comparisonWarnings).toBeUndefined();
  });

  it("does not warn about floating-point duration dust", async () => {
    const input = JSON.parse(await readText(scriptedPath));
    const paths = [resolve(dir, "step-01.json"), resolve(dir, "step-02.json")];
    for (const [index, path] of paths.entries()) {
      await writeText(path, JSON.stringify({ ...input, clock: { stepSec: index === 0 ? 0.1 : 0.2, durationSec: 1 } }));
    }
    const report = runCli(["compare", ...paths, "--bundle", "economy", "--format", "md"]).stdout;
    expect(report).not.toContain("different elapsed durations");
  });

  it("warns using the Monte Carlo draw sessions rather than the base-seed session", async () => {
    const pluginPath = resolve(dir, "seeded-warning.mjs");
    await writeText(pluginPath, `export const models = [true, false].map((seeded) => ({
      id: seeded ? "plugin.seeded-warning" : "plugin.zero-warning", version: 1,
      create: () => ({
        id: seeded ? "plugin.seeded-warning" : "plugin.zero-warning", version: 1,
        income: (ctx) => ({ unit: ctx.unit, amount: ctx.E.from(seeded && ctx.seed !== 1 ? 1 : 0) }),
        actions: () => [],
      }),
    }));`);
    const input = JSON.parse(await readText(scriptedPath));
    input.initial.wallet.amount = "0";
    input.clock.untilExpr = "money >= 1";
    input.strategy = { id: "greedy" };
    const paths = [resolve(dir, "seeded-warning.json"), resolve(dir, "zero-warning.json")];
    for (const [index, path] of paths.entries()) {
      await writeText(path, JSON.stringify({ ...input, model: { id: index === 0 ? "plugin.seeded-warning" : "plugin.zero-warning", version: 1 } }));
    }
    const report = runCli([
      "compare", ...paths, "--plugin", pluginPath, "--allow-plugin", "true", "--metric", "maxNoRewardGapSec",
      "--session-pattern", "offline-heavy", "--days", "1", "--draws", "3", "--seed", "1", "--format", "md",
    ]).stdout;
    expect(report).toContain("different active play time");
    expect(report).toContain("A: 1s, B: 300s");
  });

  it("warns about different rewarded durations in Monte Carlo milestone comparisons", async () => {
    const input = JSON.parse(await readText(scriptedPath));
    const cappedPath = resolve(dir, "offline-capped.json");
    await writeText(cappedPath, JSON.stringify({ ...input, sim: {
      ...input.sim, offline: { maxSec: 60, overflowPolicy: "clamp" },
    } }));
    const args = ["compare", cappedPath, scriptedPath, "--milestone-key", MILESTONE, "--session-pattern", "offline-heavy",
      "--days", "1", "--draws", "2", "--seed", "1"];
    const report = runCli([...args, "--metric", "timeToMilestone", "--format", "md"]).stdout;
    expect(report).toContain("different rewarded durations");
    expect(report).toContain("A: 360s, B: 86400s");
    expect(report).toContain("milestone times follow the reward clock");
    const bundle = runCliJson([...args, "--bundle", "design"]);
    const warnings = bundle._meta.comparisonWarnings.filter((warning: { code: string }) => warning.code === "design-reward-time");
    expect(warnings).toHaveLength(1);
    expect(warnings[0].metrics).toEqual(["visibleChangesPerMinute", "maxNoRewardGapSec", "timeToMilestone"]);
  });

  it("validates override defaults before invoking the strategy factory", async () => {
    // Plugins may replace a builtin id, including one accepted by --strategy.
    const pluginPath = resolve(dir, "invalid-override.mjs");
    await writeText(pluginPath, `export const strategies = [{
      id: "greedy", defaultParams: { invalid: true },
      paramsSchema: { "~standard": { validate: () => ({ success: false, issues: [{ message: "override rejected" }] }) } },
      create: () => { throw new Error("factory must not run"); },
    }];`);
    const output = runCliFailure([
      "compare", scriptedPath, scriptedPath, "--strategy", "greedy", "--plugin", pluginPath, "--allow-plugin", "true",
    ]);
    expect(output.stderr).toContain("Invalid strategy params: override rejected");
    expect(output.stderr).not.toContain("factory must not run");
  });

  it("rebuilds an override with validated legacy-raw defaults for every draw", async () => {
    const pluginPath = resolve(dir, "raw-override.mjs");
    await writeText(pluginPath, FIRST_CALL_PLUGIN
      .replaceAll("plugin.first-call", "greedy")
      .replace("create: () => {", `defaultParams: { marker: "raw" },
  paramsSchema: { "~standard": { validate: () => ({ success: true, value: { marker: "transformed" } }) } },
  create: (params) => {
    if (params.marker !== "raw") throw new Error("legacy-raw defaults were not preserved");`));
    const output = runCliJson([
      ...designArgs(scriptedPath, 3), "--strategy", "greedy", "--plugin", pluginPath, "--allow-plugin", "true",
    ]);
    expect(output.measured.a.timeToMilestone).toBe(0);
    expect(output.measured.b.timeToMilestone).toBe(0);
  });
});

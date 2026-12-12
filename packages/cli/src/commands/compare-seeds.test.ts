import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { logicalDrawSeed } from "@idlekit/core";
import { resolve } from "path";
import { createTempDir, readText, removePath, runCli, runCliFailure, runCliJson, writeText } from "../testkit/bun";

type Trial = { seed: number; a: string; b: string; better: string };
type SeedResult = {
  metric: string;
  better: string;
  detail: Record<string, unknown>;
  measured: { a: Record<string, unknown>; b: Record<string, unknown> };
  seeds: {
    count: number;
    baseSeed: number;
    confidence: number;
    method: string;
    wins: { a: number; b: number; tie: number };
    bWinShare: { estimate: number; lower: number; upper: number } | null;
    range: { a: { min: unknown; max: unknown }; b: { min: unknown; max: unknown } };
    trials: Trial[];
  };
  _meta: Record<string, any>;
};

describe("compare --seeds", () => {
  let dir = "";
  let basePath = "";
  let luckyPath = "";
  let shortPath = "";

  beforeAll(async () => {
    dir = await createTempDir("idlekit-compare-seeds");
    const scenario = JSON.parse(await readText("../../examples/tutorials/30-lucky-forge-v1.json"));
    scenario.clock = { stepSec: 1, durationSec: 300 };
    basePath = resolve(dir, "base.json");
    await writeText(basePath, JSON.stringify(scenario));
    const lucky = structuredClone(scenario);
    lucky.model.params.stochastic.crit.chance = 0.25;
    luckyPath = resolve(dir, "lucky.json");
    await writeText(luckyPath, JSON.stringify(lucky));
    shortPath = resolve(dir, "short.json");
    await writeText(shortPath, JSON.stringify({ ...scenario, clock: { stepSec: 1, durationSec: 200 } }));
  });

  afterAll(async () => {
    await removePath(dir);
  });

  const seeded = (a: string, b: string, extra: string[]): SeedResult =>
    runCliJson<SeedResult>(["compare", a, b, "--format", "json", ...extra]);

  it("ranks a seeded change by its paired seed wins", () => {
    const out = seeded(basePath, luckyPath, ["--seeds", "6", "--seed", "7"]);
    expect(out.better).toBe("b");
    expect(out.detail).toMatchObject({ source: "measured-seeds", method: "paired-seeds-exact-binomial", confidence: 0.95 });
    expect(out.seeds.wins).toEqual({ a: 0, b: 6, tie: 0 });
    expect(out.seeds.bWinShare?.estimate).toBe(1);
    expect(out.seeds.bWinShare?.lower).toBeCloseTo(0.5407418736, 8);
    expect(out.seeds.trials.map((trial) => trial.seed)).toEqual([0, 1, 2, 3, 4, 5].map((index) => logicalDrawSeed(7, index)));
    expect(out.seeds.trials.every((trial) => trial.better === "b")).toBe(true);
    // The median is the lower middle trial, so it is a measured value on each side.
    const lowerMiddle = (side: "a" | "b") =>
      [...out.seeds.trials].sort((left, right) => Number(left[side]) - Number(right[side]))[2]![side];
    expect(out.measured.a.endNetWorth).toBe(lowerMiddle("a"));
    expect(out.measured.b.endNetWorth).toBe(lowerMiddle("b"));
    expect(out._meta.seed).toBe(7);
    expect(out._meta.comparisonWarnings).toBeUndefined();
  }, 180_000);

  it("reproduces each trial with --seed and keeps earlier trials as the count grows", () => {
    const six = seeded(basePath, luckyPath, ["--seeds", "6", "--seed", "7"]);
    const trial = six.seeds.trials[3]!;
    const single = runCliJson(["compare", basePath, luckyPath, "--seed", String(trial.seed), "--format", "json"]);
    expect(single.measured.a.endNetWorth).toBe(trial.a);
    expect(single.measured.b.endNetWorth).toBe(trial.b);
    expect(single.better).toBe(trial.better);
    const two = seeded(basePath, luckyPath, ["--seeds", "2", "--seed", "7"]);
    expect(two.seeds.trials).toEqual(six.seeds.trials.slice(0, 2));
  }, 180_000);

  it("keeps the default seed and moves the run id", () => {
    const plain = runCliJson(["compare", basePath, luckyPath, "--format", "json"]);
    const three = seeded(basePath, luckyPath, ["--seeds", "3"]);
    const four = seeded(basePath, luckyPath, ["--seeds", "4"]);
    expect(three._meta.seed).toBe(plain._meta.seed);
    expect(four._meta.seed).toBe(plain._meta.seed);
    expect(three.seeds.baseSeed).toBe(plain._meta.seed);
    expect(new Set([plain._meta.runId, three._meta.runId, four._meta.runId]).size).toBe(3);
    expect(four.seeds.trials.slice(0, 3)).toEqual(three.seeds.trials);
  }, 180_000);

  it("skips repeated logical seeds and keeps the trial prefix and warning coverage", async () => {
    // For base 537 the draws at indexes 239 and 816 both yield 3933471737.
    const input = JSON.parse(await readText("../../examples/simple-linear.json"));
    input.clock.durationSec = 1;
    const a = resolve(dir, "one-second.json");
    const b = resolve(dir, "two-seconds.json");
    await writeText(a, JSON.stringify(input));
    input.clock.durationSec = 2;
    await writeText(b, JSON.stringify(input));
    const run = (count: number) => seeded(a, b, ["--seed", "537", "--seeds", String(count)]);
    const result = run(817);
    const seeds = result.seeds.trials.map((trial) => trial.seed);
    expect(new Set(seeds).size).toBe(817);
    expect(seeds[816]).toBe(logicalDrawSeed(537, 817));
    expect(result._meta.comparisonWarnings[0].seeds).toEqual(seeds);
    expect(run(820).seeds.trials.slice(0, 817)).toEqual(result.seeds.trials);
  }, 180_000);

  it("keeps borderline win intervals readable and respects the seed limit in advice", async () => {
    const plugin = resolve(dir, "parity.mjs");
    await writeText(plugin, `export const models = [{
      id: "plugin.parity", version: 1,
      create: () => ({
        id: "plugin.parity", version: 1,
        income: (ctx) => ({ unit: ctx.unit, amount: ctx.E.from(ctx.seed % 2 === 0 ? 2 : 0) }),
        actions: () => [],
      }),
    }];`);
    const a = "../../examples/simple-linear.json";
    const input = JSON.parse(await readText(a));
    input.model = { id: "plugin.parity", version: 1 };
    const b = resolve(dir, "parity.json");
    await writeText(b, JSON.stringify(input));
    const report = (first: string, second: string, count: number) => runCli([
      "review", "compare", first, second, "--duration", "1", "--seed", "113", "--seeds", String(count),
      "--plugin", plugin, "--allow-plugin", "true",
    ]).stdout;
    const close = report(a, b, 67);
    expect(close).toContain("| 25 / 42 / 0 | 0.627 (0.5001–0.742) | B |");
    expect(close).toContain("B win share 0.5001–0.742");
    expect(report(b, a, 67)).toContain("| 42 / 25 / 0 | 0.373 (0.258–0.4999) | A |");
    const limit = report(a, b, 1000);
    expect(limit).toContain("| inconclusive |");
    expect(limit).not.toContain("Add seeds");
    expect(limit).toContain("1000-seed limit");
  }, 180_000);

  it("ties identical scenarios and leaves a short unanimous split inconclusive", () => {
    const same = seeded(basePath, basePath, ["--seeds", "3", "--seed", "7"]);
    expect(same.better).toBe("tie");
    expect(same.seeds.wins).toEqual({ a: 0, b: 0, tie: 3 });
    expect(same.seeds.bWinShare).toBeNull();
    const short = seeded(basePath, luckyPath, ["--seeds", "3", "--seed", "7"]);
    expect(short.seeds.wins).toEqual({ a: 0, b: 3, tie: 0 });
    expect(short.better).toBe("inconclusive");
    const md = runCli(["compare", basePath, luckyPath, "--seeds", "3", "--seed", "7", "--format", "md"]).stdout;
    expect(md).toContain("- Seeds: 3 paired seeds from base seed 7.");
    expect(md).toContain("| Metric | A (median) | B (median) | Preference | Seed wins A / B / tie | B win share (95% CI) | Better over seeds |");
    expect(md).toContain("| higher | 0 / 3 / 0 | 1 (0.292–1) | inconclusive |");
    expect(md).toContain("neither side wins enough seeds on endNetWorth to clear 95% confidence");
    expect(md).toContain("A unanimous split needs at least 6 decided seeds to clear 95% confidence; `endNetWorth` has 3.");
    expect(md).not.toContain("Select intent-relevant metrics");
  }, 180_000);

  it("withholds a metric that any trial measured under mismatched conditions", () => {
    const out = seeded(basePath, shortPath, ["--seeds", "3", "--seed", "7"]);
    expect(out.better).toBe("undetermined");
    // The withheld verdict is still the seed verdict: A wins all three seeds, too few to clear 95%.
    expect(out.detail.measuredBetter).toBe("inconclusive");
    expect(out.seeds.wins).toEqual({ a: 3, b: 0, tie: 0 });
    expect(out.seeds.trials.every((trial) => trial.better === "undetermined")).toBe(true);
    expect(out._meta.comparisonWarnings).toEqual([{
      code: "economy-duration",
      metrics: ["endNetWorth"],
      message: "Economy runs cover different elapsed durations (A: 300s, B: 200s). Set a common --duration and check whether either run stopped early.",
      seeds: out.seeds.trials.map((trial) => trial.seed),
    }]);
    const md = runCli(["compare", basePath, shortPath, "--seeds", "3", "--seed", "7", "--format", "md"]).stdout;
    expect(md).toContain("(3 of 3 seeds)");
    expect(md).toContain("Check the run conditions for endNetWorth");
  }, 180_000);

  it("counts inconclusive bundle metrics", () => {
    const out = runCliJson(["compare", basePath, luckyPath, "--bundle", "economy", "--seeds", "3", "--seed", "7", "--format", "json"]);
    const verdicts = out.results.map((result: SeedResult) => result.better);
    expect(verdicts).toEqual(["inconclusive", "inconclusive", "tie"]);
    expect(out.summary.winners).toEqual({ a: 0, b: 0, tie: 1, inconclusive: 2 });
  }, 180_000);

  it("refuses fewer than two seeds, more than the limit, and charts", () => {
    for (const count of ["1", "1001", "2.5"]) {
      const failed = runCliFailure(["compare", basePath, luckyPath, "--seeds", count]);
      expect(failed.stderr + failed.stdout).toContain("Invalid --seeds");
    }
    const charted = runCliFailure(["compare", basePath, luckyPath, "--seeds", "2", "--chart-out", resolve(dir, "chart.svg")]);
    expect(charted.stderr + charted.stdout).toContain("--seeds does not draw charts");
  }, 180_000);
});

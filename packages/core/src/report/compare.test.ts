import { describe, expect, it } from "bun:test";
import { compareScenarios, seedComparisonVerdict, type SeedOutcome } from "./compare";
import type { ScenarioV1 } from "../scenario/types";
import { alphaInfiniteSuffix } from "../notation/suffixer";

function scenario(amount: string): ScenarioV1 {
  return {
    schemaVersion: 1,
    unit: { code: "COIN" },
    policy: { mode: "drop" },
    model: { id: "m", version: 1 },
    initial: {
      wallet: { unit: "COIN", amount },
    },
    clock: { stepSec: 1, durationSec: 100 },
  };
}

describe("compareScenarios", () => {
  it("accepts the canonical alpha-infinite formatter's suffix mapping", () => {
    for (const index of [1, 2, 26, 27, 676, 677, 17576, 18252, 18253, 1_000_000]) {
      const amount = `1${alphaInfiniteSuffix(index)}`;
      expect(compareScenarios({ a: scenario(amount), b: scenario(`1e${index * 3}`), metric: "endMoney" }).better)
        .toBe("tie");
    }
  });
  it("preserves long significant decimal strings with interior and trailing zero runs", () => {
    const stem = `1${"0".repeat(40_000)}`;
    expect(compareScenarios({ a: scenario(`${stem}1`), b: scenario(`${stem}0`), metric: "endMoney" }).better).toBe("a");
  });
  for (const [a, b, better] of [
    ["1e400", "1e300", "a"],
    ["-1e400", "-1e300", "b"],
    ["1e-400", "0", "a"],
    ["9007199254740993", "9007199254740992", "a"],
    ["1.0000000000000000001e400", "1e400", "a"],
    [".01e402", "100e398", "tie"],
    ["-0", "0e9999", "tie"],
    ["1e9007199254740993", "1e9007199254740992", "a"],
    ["1aa", "1000", "tie"],
    ["1ab", "1aa", "a"],
    ["-1AA", "-999", "b"],
    ["1az", "1e78", "tie"],
    ["1ba", "1e81", "tie"],
    ["1zz", "1e2028", "tie"],
    ["1aaa", "1e2031", "tie"],
    [".001aa", "1", "tie"],
    ["1e-3aa", "1", "tie"],
    ["1e400aa", "1e403", "tie"],
    ["1e9007199254740993aa", "1e9007199254740996", "tie"],
  ] as const) {
    for (const metric of ["endMoney", "endNetWorth"] as const) {
      it(`orders static ${metric}: ${a} against ${b}`, () => {
        const left = scenario(metric === "endMoney" ? a : "0");
        const right = scenario(metric === "endMoney" ? b : "0");
        const out = compareScenarios({
          a: { ...left, initial: { ...left.initial, maxMoneyEver: a } },
          b: { ...right, initial: { ...right.initial, maxMoneyEver: b } }, metric,
        });
        expect(out.better).toBe(better);
        expect(compareScenarios({ a: scenario(b), b: scenario(a), metric }).better)
          .toBe(better === "tie" ? "tie" : better === "a" ? "b" : "a");
      });
    }
  }

  for (const amount of ["NaN", "Infinity", "1e", "", "0x10", "1a", "1aa COIN", "1.", "1.e3", "1.aa"]) {
    it(`rejects invalid static monetary input ${JSON.stringify(amount)}`, () => {
      expect(() => compareScenarios({ a: scenario(amount), b: scenario("1"), metric: "endMoney" }))
        .toThrow(/decimal/i);
    });
  }

  it("uses measured metrics when provided", () => {
    const out = compareScenarios({
      a: scenario("1"),
      b: scenario("999999"),
      metric: "droppedRate",
      measured: {
        a: { droppedRate: 0.01 },
        b: { droppedRate: 0.2 },
      },
    });

    expect(out.better).toBe("a");
    expect((out.detail as any).source).toBe("measured");
  });

  it("falls back to static scores when measured metrics are missing", () => {
    const out = compareScenarios({
      a: scenario("10"),
      b: scenario("20"),
      metric: "endMoney",
    });

    expect(out.better).toBe("b");
    expect((out.detail as any).source).toBe("static");
  });

  it("applies lower-is-better for eta metric", () => {
    const out = compareScenarios({
      a: scenario("10"),
      b: scenario("20"),
      metric: "etaToTargetWorth",
      measured: {
        a: { etaToTargetWorth: 120 },
        b: { etaToTargetWorth: 300 },
      },
    });

    expect(out.better).toBe("a");
  });

  it("uses measuredDecision comparator when provided", () => {
    const out = compareScenarios({
      a: scenario("1e3000"),
      b: scenario("1e2000"),
      metric: "endMoney",
      measuredDecision: () => "a",
      measured: {
        a: { endMoney: 3000 },
        b: { endMoney: 2000 },
      },
    });

    expect(out.better).toBe("a");
    expect((out.detail as any).source).toBe("measured");
  });

  for (const metric of ["endMoney", "endNetWorth", "droppedRate", "etaToTargetWorth", "visibleChangesPerMinute"] as const) {
    for (const [a, b] of [[1, Number.NaN], [Number.NaN, 1], [1, Infinity], [-Infinity, 1], [Number.NaN, Number.NaN]] as const) {
      it(`rejects non-finite measured ${metric} ${a} against ${b} without a decision`, () => {
        expect(() => compareScenarios({
          a: scenario("1"),
          b: scenario("1"),
          metric,
          measured: { a: { [metric]: a }, b: { [metric]: b } },
        })).toThrow(/finite/);
      });
    }
    it(`rejects a non-finite measured ${metric} even when the other side is unmeasured`, () => {
      expect(() => compareScenarios({ a: scenario("1"), b: scenario("1"), metric, measured: { a: { [metric]: Number.NaN } } }))
        .toThrow(/finite/);
    });
  }

  it("leaves non-finite measured detail to a decision callback", () => {
    const out = compareScenarios({
      a: scenario("0"),
      b: scenario("1"),
      metric: "endMoney",
      measuredDecision: () => "b",
      measured: { a: { endMoney: Number.NEGATIVE_INFINITY }, b: { endMoney: 0 } },
    });
    expect(out.better).toBe("b");
    expect((out.detail as any).aScore).toBe(Number.NEGATIVE_INFINITY);
  });

  it("compares huge scientific notation safely in static fallback", () => {
    const out = compareScenarios({
      a: scenario("1e10000"),
      b: scenario("1e9999"),
      metric: "endMoney",
    });

    expect(out.better).toBe("a");
    expect((out.detail as any).source).toBe("static");
  });
});

describe("seedComparisonVerdict", () => {
  const repeat = (outcome: SeedOutcome, count: number): SeedOutcome[] => Array.from({ length: count }, () => outcome);

  it("names a side only when the win-share interval clears one half", () => {
    const unanimous = seedComparisonVerdict(repeat("b", 6));
    expect(unanimous.better).toBe("b");
    expect(unanimous.wins).toEqual({ a: 0, b: 6, tie: 0 });
    expect(unanimous.bWinShare?.estimate).toBe(1);
    expect(unanimous.bWinShare?.lower).toBeCloseTo(0.5407418736, 9);
    expect(seedComparisonVerdict(repeat("a", 6)).better).toBe("a");
    // Five of five cannot exclude one half at 95%.
    const short = seedComparisonVerdict(repeat("b", 5));
    expect(short.better).toBe("inconclusive");
    expect(short.bWinShare?.lower).toBeLessThan(0.5);
    // Nine of ten clears it; seven of ten does not.
    expect(seedComparisonVerdict([...repeat("a", 9), "b"]).better).toBe("a");
    expect(seedComparisonVerdict([...repeat("a", 7), ...repeat("b", 3)]).better).toBe("inconclusive");
  });

  it("withholds a verdict when a confidence bound equals one half", () => {
    // Of the 2^36 equally likely sequences, exactly 8,348,899,448 have at least 22 wins.
    const confidence = 1 - (2 * 8_348_899_448) / 2 ** 36;
    const a = [...repeat("a", 22), ...repeat("b", 14)];
    const b = [...repeat("b", 22), ...repeat("a", 14)];
    const aResult = seedComparisonVerdict(a, confidence);
    const bResult = seedComparisonVerdict(b, confidence);
    expect(aResult.better).toBe("inconclusive");
    expect(bResult.better).toBe("inconclusive");
    expect(aResult.bWinShare!.upper).toBe(0.5);
    expect(bResult.bWinShare!.lower).toBe(0.5);
    expect(seedComparisonVerdict(a, confidence - 1e-6).better).toBe("a");
    expect(seedComparisonVerdict(b, confidence - 1e-6).better).toBe("b");
  });

  it("drops ties from the decided seeds and calls an all-tie run a tie", () => {
    const mixed = seedComparisonVerdict([...repeat("tie", 4), ...repeat("b", 6)]);
    expect(mixed.better).toBe("b");
    expect(mixed.wins).toEqual({ a: 0, b: 6, tie: 4 });
    expect(mixed.bWinShare?.estimate).toBe(1);
    const tied = seedComparisonVerdict(repeat("tie", 3));
    expect(tied).toEqual({ better: "tie", wins: { a: 0, b: 0, tie: 3 }, confidence: 0.95, bWinShare: null });
  });

  it("reads the confidence level", () => {
    // Four of four: the 95% lower bound is 0.398, the 80% one is 0.562.
    expect(seedComparisonVerdict(repeat("b", 4)).better).toBe("inconclusive");
    expect(seedComparisonVerdict(repeat("b", 4), 0.8).better).toBe("b");
  });

  it("refuses an empty run, an unknown outcome, and a confidence outside (0, 1)", () => {
    expect(() => seedComparisonVerdict([])).toThrow(RangeError);
    expect(() => seedComparisonVerdict(["undetermined" as SeedOutcome])).toThrow(RangeError);
    expect(() => seedComparisonVerdict(repeat("tie", 2), 1)).toThrow(RangeError);
    expect(() => seedComparisonVerdict(repeat("b", 2), 0)).toThrow(RangeError);
  });
});

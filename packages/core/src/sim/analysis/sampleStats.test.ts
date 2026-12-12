import { describe, expect, it } from "bun:test";
import { binomialProportionInterval } from "./sampleStats";

// Reference bounds from a direct binomial-sum bisection (math.comb), independent of the log-space pmf here.
const REFERENCE: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [0, 6, 0.95, 0, 0.4592581264],
  [6, 6, 0.95, 0.5407418736, 1],
  [0, 5, 0.95, 0, 0.5218237501],
  [5, 5, 0.95, 0.4781762499, 1],
  [5, 10, 0.95, 0.1870860284, 0.8129139716],
  [1, 10, 0.95, 0.0025285785, 0.445016117],
  [9, 10, 0.95, 0.554983883, 0.9974714215],
  [7, 20, 0.95, 0.1539092048, 0.5921885345],
  [0, 1, 0.95, 0, 0.975],
  [1, 1, 0.95, 0.025, 1],
  [500, 1000, 0.95, 0.468549173, 0.531450827],
  [3, 10, 0.9, 0.0872644339, 0.6066242161],
];

function binomialTail(n: number, from: number, to: number, p: number): number {
  let total = 0;
  for (let k = from; k <= to; k += 1) {
    let coefficient = 1;
    for (let i = 0; i < k; i += 1) coefficient = (coefficient * (n - i)) / (i + 1);
    total += coefficient * p ** k * (1 - p) ** (n - k);
  }
  return total;
}

describe("binomialProportionInterval", () => {
  it("matches exact Clopper-Pearson bounds", () => {
    for (const [successes, trials, confidence, lower, upper] of REFERENCE) {
      const interval = binomialProportionInterval(successes, trials, confidence);
      expect(interval.lower).toBeCloseTo(lower, 9);
      expect(interval.upper).toBeCloseTo(upper, 9);
    }
  });

  it("puts (1 - confidence) / 2 in each tail at its bounds", () => {
    for (let successes = 0; successes <= 12; successes += 1) {
      const { lower, upper } = binomialProportionInterval(successes, 12);
      if (successes > 0) expect(binomialTail(12, successes, 12, lower)).toBeCloseTo(0.025, 10);
      if (successes < 12) expect(binomialTail(12, 0, successes, upper)).toBeCloseTo(0.025, 10);
      expect(lower).toBeLessThanOrEqual(successes / 12);
      expect(upper).toBeGreaterThanOrEqual(successes / 12);
    }
  });

  it("needs six unanimous trials to exclude one half at 95%", () => {
    expect(binomialProportionInterval(5, 5).lower).toBeLessThan(0.5);
    expect(binomialProportionInterval(6, 6).lower).toBeGreaterThan(0.5);
    expect(binomialProportionInterval(0, 6).upper).toBeLessThan(0.5);
  });

  it("keeps the two bounds symmetric when the confidence is just below one", () => {
    const confidence = 1 - Number.EPSILON / 2;
    const balanced = binomialProportionInterval(500, 1000, confidence);
    expect(balanced.upper).toBeCloseTo(0.629337777151645, 11);
    expect(balanced.upper).toBeCloseTo(1 - balanced.lower, 12);
    const rare = binomialProportionInterval(1, 1000, confidence);
    const common = binomialProportionInterval(999, 1000, confidence);
    expect(rare.upper).toBeCloseTo(1 - common.lower, 12);
  });

  it("refuses counts and confidences it cannot bound", () => {
    expect(() => binomialProportionInterval(0, 0)).toThrow(RangeError);
    expect(() => binomialProportionInterval(3, 2)).toThrow(RangeError);
    expect(() => binomialProportionInterval(-1, 2)).toThrow(RangeError);
    expect(() => binomialProportionInterval(1.5, 2)).toThrow(RangeError);
    expect(() => binomialProportionInterval(1, 2, 1)).toThrow(RangeError);
    expect(() => binomialProportionInterval(1, 2, 0)).toThrow(RangeError);
    expect(() => binomialProportionInterval(1, 2, Number.NaN)).toThrow(RangeError);
  });
});

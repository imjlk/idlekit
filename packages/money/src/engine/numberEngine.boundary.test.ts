import { describe, expect, it } from "bun:test";
import { createBreakInfinityEngine, createNumberEngine } from "./breakInfinity";

const N = createNumberEngine();
const D = createBreakInfinityEngine();

describe("number engine boundaries", () => {
  it("rejects blank and non-numeric strings instead of loading 0 or NaN", () => {
    for (const text of ["", " ", "\n", "abc", "1abc", "1,000"]) {
      expect(() => N.from(text)).toThrow(/Invalid number string/);
    }
  });

  it("rejects the same corrupt strings on both engines", () => {
    for (const text of ["", " ", "\n", "abc", "1abc", "1,000", "1_000", "0x10", "0b11", "0o7", "1e", "e5", "-NaN", "nan", "infinity", "1e5.", "1e.5"]) {
      expect(() => N.from(text)).toThrow(/Invalid number string/);
      expect(() => D.from(text)).toThrow(/Invalid number string/);
    }
    // A long digit run with a bad tail is rejected in linear time, not by trying every digit split.
    const started = performance.now();
    for (const text of [`${"1".repeat(50_000)}x`, `${"0".repeat(50_000)}x`, `1.${"0".repeat(50_000)}x`]) {
      expect(() => N.from(text)).toThrow(/Invalid number string/);
      expect(() => D.from(text)).toThrow(/Invalid number string/);
    }
    expect(performance.now() - started).toBeLessThan(1000);
    // A fractional exponent is break_infinity notation; the Number engine has no reading for it.
    expect(() => N.from("1e5.5")).toThrow(/Invalid number string/);
    expect(D.absLog10(D.from("1e400.5"))).toBeCloseTo(400.5, 9);
    for (const [text, value] of [["+1.5", 1.5], [".5", 0.5], ["5.", 5], ["  2E3  ", 2000], ["-1e-7", -1e-7]] as const) {
      expect(N.from(text)).toBe(value);
      expect(D.toNumber(D.from(text))).toBe(value);
    }
  });

  it("still reads every string its own toString writes", () => {
    for (const value of [0, 1.5, -2e-300, Number.MAX_VALUE, Number.MIN_VALUE, Infinity, -Infinity, Number.NaN]) {
      expect(Object.is(N.from(N.toString(value)), value)).toBeTrue();
    }
    for (const text of ["0", "1.5", "-2e-300", "1e+400", "-9.995e+1000", "1e1000000000000000000000", "NaN"]) {
      const value = D.from(text);
      expect(D.toString(D.from(D.toString(value)))).toBe(D.toString(value));
    }
    expect(D.toString(D.from("Infinity"))).toBe(D.toString(D.from(Infinity)));
  });

  it("compares equal infinities as equal", () => {
    expect(N.cmp(Infinity, Infinity)).toBe(0);
    expect(N.cmp(-Infinity, -Infinity)).toBe(0);
    expect(N.cmp(Infinity, -Infinity)).toBe(1);
    expect(N.cmp(-Infinity, Infinity)).toBe(-1);
    expect(N.cmp(Infinity, Number.MAX_VALUE)).toBe(1);
  });

  it("orders NaN the same way on both engines: equal to itself and above every other value", () => {
    const pairs = [
      [N, Number.NaN, [1, -1, 0, Infinity, -Infinity]],
      [D, D.from(Number.NaN), [D.from(1), D.from(-1), D.zero(), D.from(Infinity), D.from("1e400")]],
      [D, D.from("NaN"), [D.from(1)]],
    ] as const;
    for (const [E, nan, others] of pairs as unknown as Array<[typeof N, number, number[]]>) {
      for (const other of others) {
        expect(E.cmp(nan, other)).toBe(1);
        expect(E.cmp(other, nan)).toBe(-1);
      }
      expect(E.cmp(nan, nan)).toBe(0);
    }
    expect(N.isFinite(Number.NaN)).toBeFalse();
    expect(D.isFinite(D.from(Number.NaN))).toBeFalse();
    expect(D.cmp(D.from(Infinity), D.from(Infinity))).toBe(0);
    expect(D.cmp(D.from(2), D.from(1))).toBe(1);
  });

  it("treats values within epsilon as equal, including around zero", () => {
    expect(N.cmp(1e-13, -1e-13)).toBe(0);
    expect(N.cmp(0.1 + 0.2, 0.3)).toBe(0);
    expect(createNumberEngine({ epsilon: 0 }).cmp(0.1 + 0.2, 0.3)).toBe(1);
  });

  it("reports magnitude for zero, subnormals, and the top of the range", () => {
    expect(N.absLog10(0)).toBe(-Infinity);
    expect(N.absLog10(-0)).toBe(-Infinity);
    expect(N.absLog10(Number.MIN_VALUE)).toBeCloseTo(-323.3, 1);
    expect(N.absLog10(-Number.MAX_VALUE)).toBeCloseTo(308.25, 2);
    expect(N.absLog10(Infinity)).toBe(Infinity);
    expect(Number.isNaN(N.absLog10(Number.NaN))).toBeTrue();
  });

  it("overflows to Infinity in arithmetic, which isFinite reports", () => {
    const big = N.mul(Number.MAX_VALUE, 2);
    expect(big).toBe(Infinity);
    expect(N.isFinite(big)).toBeFalse();
    expect(D.isFinite(D.mul(D.from(Number.MAX_VALUE), 2))).toBeTrue();
  });

  it("keeps Decimal magnitudes far past 1e308", () => {
    expect(D.absLog10(D.from("1e1000"))).toBe(1000);
    expect(D.absLog10(D.from("1e-1000"))).toBe(-1000);
    expect(D.cmp(D.from("1e-1000"), D.zero())).toBe(0);
  });
});

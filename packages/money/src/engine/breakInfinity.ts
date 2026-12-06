import type { Engine } from "./types";
import Decimal from "break_infinity.js";
import type { DecimalSource } from "break_infinity.js";

export type NumberEngineOptions = Readonly<{
  epsilon?: number;
}>;

export type BreakInfinityEngineOptions = Readonly<{
  epsilon?: DecimalSource;
}>;

/**
 * Plain decimal text with an optional sign, fraction and exponent, or a non-finite spelling `toString`
 * writes. The point is mandatory inside the optional fraction group, so a long digit run that fails
 * to match is rejected in linear time instead of trying every split between two digit quantifiers.
 */
const NUMERIC_TEXT = /^(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[+-]?Infinity|NaN)$/;

/** break_infinity also reads a fractional exponent (`1e400.5` is 10^400.5), which `Number` cannot. */
const DECIMAL_TEXT = /^(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+(?:\.\d+)?)?|[+-]?Infinity|NaN)$/;

/**
 * Both engines reject the same corrupt text. `Number("")` is 0, `Number("0x10")` is 16, and
 * `new Decimal("0x10")` or `new Decimal("1abc")` silently load a different balance, so blank,
 * radix-prefixed, separated or otherwise corrupt text is rejected before either parser sees it.
 * The literals `"NaN"` and `"Infinity"` are still accepted because `toString` writes them.
 */
function numericText(input: string, grammar: RegExp = NUMERIC_TEXT): string {
  const text = input.trim();
  if (!grammar.test(text)) {
    throw new TypeError(`Invalid number string: ${JSON.stringify(input)}`);
  }
  return text;
}

function parseNumberText(input: string): number {
  return Number(numericText(input));
}

/**
 * Both engines order NaN the same way: equal to itself and above every other value, +Infinity
 * included (the order Java's `Double.compare` uses). `cmp` stays antisymmetric, and a NaN wallet
 * keeps flowing to callers that report it as invalid. Guard with `isFinite` before deciding on it.
 */
function nanOrder(aIsNaN: boolean, bIsNaN: boolean): -1 | 0 | 1 | undefined {
  if (aIsNaN) return bIsNaN ? 0 : 1;
  return bIsNaN ? -1 : undefined;
}

export function createNumberEngine(opts?: NumberEngineOptions): Engine<number> {
  const epsilon = opts?.epsilon ?? 1e-12;

  return {
    comparisonIsExact: epsilon === 0,
    zero: () => 0,
    from(input) {
      if (typeof input === "number") return input;
      if (typeof input === "string") return parseNumberText(input);
      return input;
    },
    add: (a, b) => a + b,
    sub: (a, b) => a - b,
    mul: (a, k) => a * k,
    div: (a, k) => a / k,
    mulN: (a, b) => a * b,
    divN: (a, b) => a / b,
    cmp(a, b) {
      const nan = nanOrder(Number.isNaN(a), Number.isNaN(b));
      if (nan !== undefined) return nan;
      // Equal infinities subtract to NaN, which would otherwise read as "greater".
      if (a === b) return 0;
      const d = a - b;
      if (Math.abs(d) <= epsilon) return 0;
      return d < 0 ? -1 : 1;
    },
    absLog10(a) {
      const n = Math.abs(a);
      if (n === 0) return -Infinity;
      return Math.log10(n);
    },
    isFinite: (a) => Number.isFinite(a),
    toString: (a) => String(a),
    toNumber: (a) => a,
  };
}

function toDecimal(input: DecimalSource | Decimal): Decimal {
  if (input instanceof Decimal) return input;
  return new Decimal(typeof input === "string" ? numericText(input, DECIMAL_TEXT) : input);
}

function decimalIsNaN(value: Decimal): boolean {
  return Number.isNaN(value.mantissa) || Number.isNaN(value.exponent);
}

function decimalIsFinite(value: Decimal): boolean {
  return Number.isFinite(value.mantissa) && Number.isFinite(value.exponent);
}

/** `String(1e21)` is `"1e+21"`. Settlement text needs one plain decimal exponent. */
function plainExponent(exponent: number): string {
  if (!Number.isFinite(exponent)) return String(exponent);
  const sign = exponent < 0 ? "-" : "";
  const magnitude = Math.abs(exponent);
  if (magnitude < 1e21) return `${sign}${String(magnitude)}`;
  const text = magnitude.toExponential();
  const match = /^(\d+)(?:\.(\d+))?e\+(\d+)$/.exec(text);
  if (!match?.[1] || !match[3]) return `${sign}${text}`;
  const fraction = match[2] ?? "";
  const zeros = Number(match[3]) - fraction.length;
  if (!Number.isInteger(zeros) || zeros < 0) return `${sign}${text}`;
  return `${sign}${match[1]}${fraction}${"0".repeat(zeros)}`;
}

export function createBreakInfinityEngine(opts?: BreakInfinityEngineOptions): Engine<Decimal> {
  const epsilon = toDecimal(opts?.epsilon ?? "1e-12");

  return {
    comparisonIsExact: epsilon.eq(0),
    zero: () => new Decimal(0),
    from(input) {
      return toDecimal(input);
    },
    add: (a, b) => a.add(b),
    sub: (a, b) => a.sub(b),
    mul: (a, k) => a.mul(k),
    div: (a, k) => a.div(k),
    mulN: (a, b) => a.mul(b),
    divN: (a, b) => a.div(b),
    cmp(a, b) {
      const nan = nanOrder(decimalIsNaN(a), decimalIsNaN(b));
      if (nan !== undefined) return nan;
      const d = a.sub(b);
      if (d.abs().lte(epsilon)) return 0;
      return d.lt(0) ? -1 : 1;
    },
    absLog10(a) {
      if (a.eq(0)) return -Infinity;
      return a.absLog10();
    },
    isFinite: decimalIsFinite,
    toString(value) {
      const text = value.toString();
      const underflow = (text === "0" || text === "-0") && value.mantissa !== 0;
      if (!underflow && text !== "Infinity" && text !== "-Infinity") return text;
      if (!decimalIsFinite(value)) return text;
      const sign = value.mantissa < 0 ? "-" : "";
      const digits = String(Math.abs(value.mantissa));
      return `${sign}${digits}e${plainExponent(value.exponent)}`;
    },
    toNumber: (a) => a.toNumber(),
  };
}

// Canonical break_infinity.js adapter.
export const breakInfinityEngine = createBreakInfinityEngine();

export { Decimal };

import { z } from "zod";
import type { Engine } from "../engine/types";
import type { StandardSchema } from "../scenario/standardSchema";
import { zodStandardSchema } from "../scenario/validate";

/*
 * Helpers shared by the built-in models. Not exported from the package barrel.
 */

// The runtime trims before it matches. The padding is in the pattern too, so the published JSON Schema accepts what parse accepts.
const DECIMAL = /^\s*[+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?\s*$/;

/** A non-negative decimal or scientific amount, kept as a string so a big-number engine does not read it through a Number. */
export const nonNegativeAmount = z
  .string()
  .trim()
  .regex(DECIMAL, "must be a non-negative decimal or scientific amount, for example '12' or '1.5e30'");

/** Whether a `nonNegativeAmount` string is above zero, read from its digits so `"1e-400"` counts as positive. */
export function isPositiveAmountText(value: string): boolean {
  return /[1-9]/.test(value.trim().split(/[eE]/)[0]!);
}

/** A `nonNegativeAmount` above zero. The Number engine reads a value below its range as 0; see `positiveAmountOf`. */
export function positiveAmount(label: string) {
  return nonNegativeAmount.refine(isPositiveAmountText, `${label} must be > 0`);
}

/** A positive finite number such as a growth factor. */
export const growthFactor = z.number().finite().min(1);

/** An identifier used in an action id or a vars key. */
export const modelKey = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,47}$/, "must start with a lowercase letter and use only a-z, 0-9, '_' or '-'");

export class BuiltinModelRangeError extends RangeError {
  /** `bound: "min"` reports a positive amount that the engine rounds to 0. */
  constructor(modelId: string, label: string, bound: "max" | "min" = "max") {
    super(
      bound === "max"
        ? `${modelId} ${label} exceeds the selected engine's finite range. Use a big-number engine such as breakInfinity, or reduce the inputs.`
        : `${modelId} ${label} is positive but the selected engine reads it as 0. Use a big-number engine such as breakInfinity, or raise the value.`,
    );
    this.name = "BuiltinModelRangeError";
  }
}

export function finiteAmount<N>(E: Engine<N>, value: N, modelId: string, label: string): N {
  if (!E.isFinite(value)) throw new BuiltinModelRangeError(modelId, label);
  return value;
}

/** Parse a validated amount string in the engine. */
export function amountOf<N>(E: Engine<N>, raw: string, modelId: string, label: string): N {
  return finiteAmount(E, E.from(raw), modelId, label);
}

/** Parse a `positiveAmount` string, refusing one the engine rounds to 0 (the Number engine below about 5e-324). */
export function positiveAmountOf<N>(E: Engine<N>, raw: string, modelId: string, label: string): N {
  const value = amountOf(E, raw, modelId, label);
  // `cmp` treats anything within its epsilon as equal to 0, so read exact zero from the log instead.
  if (E.absLog10(value) === Number.NEGATIVE_INFINITY) throw new BuiltinModelRangeError(modelId, label, "min");
  return value;
}

/**
 * 10^exponent in the engine without passing Infinity to `E.from`.
 * A number engine rejects an exponent above its range through `finiteAmount` at the caller.
 */
export function pow10<N>(E: Engine<N>, exponent: number): N {
  if (!Number.isFinite(exponent)) return E.from(exponent > 0 ? "1e400" : "0");
  if (Math.abs(exponent) < 300) return E.from(Math.pow(10, exponent));
  const whole = Math.floor(exponent);
  const mantissa = Math.pow(10, exponent - whole);
  return E.from(`${mantissa}e${whole}`);
}

/** Compute g^n and 1+g+...+g^(n-1) in O(log n), without overflowing a Number first. */
function geometricFactors<N>(E: Engine<N>, growth: number, count: number): { power: N; sum: N } {
  let power = E.from(1);
  let sum = E.zero();
  let blockPower = E.from(growth);
  let blockSum = E.from(1);
  for (let remaining = count; remaining > 0; remaining = Math.floor(remaining / 2)) {
    if (remaining % 2 === 1) {
      sum = E.add(sum, E.mulN(power, blockSum));
      power = E.mulN(power, blockPower);
    }
    if (remaining > 1) {
      blockSum = E.add(blockSum, E.mulN(blockPower, blockSum));
      blockPower = E.mulN(blockPower, blockPower);
    }
  }
  return { power, sum };
}

/**
 * 1 + g + ... + g^(n-1) as a Number, possibly Infinity. When g^n is close to 1, `g^n - 1` cancels and loses about
 * log2(1 / (n ln g)) bits, so below `n ln g = 1/8` the sum is read from expm1 and log1p instead.
 */
function geometricSumNumber(growth: number, count: number): number {
  if (count === 1) return 1;
  const step = growth - 1;
  const exponent = count * Math.log1p(step);
  return exponent < 0.125 ? Math.expm1(exponent) / step : (Math.pow(growth, count) - 1) / step;
}

/** growth^start in the engine. */
export function geometricPower<N>(E: Engine<N>, growth: number, start: number): N {
  if (start <= 0) return E.from(1);
  const direct = Math.pow(growth, start);
  return Number.isFinite(direct) ? E.from(direct) : geometricFactors(E, growth, start).power;
}

/**
 * base * (growth^start + ... + growth^(start+count-1)): the price of `count` purchases after `start` owned.
 * `growth === 1` is the flat price `base * count`.
 */
export function geometricSeries<N>(E: Engine<N>, base: N, growth: number, start: number, count: number): N {
  if (count <= 0) return E.zero();
  if (growth === 1) return E.mul(base, count);
  const sumNumber = geometricSumNumber(growth, count);
  const sumFactor = Number.isFinite(sumNumber) ? E.from(sumNumber) : geometricFactors(E, growth, count).sum;
  const direct = E.mulN(E.mulN(base, geometricPower(E, growth, start)), sumFactor);
  const logBase = E.absLog10(base);
  if (E.isFinite(direct) || !Number.isFinite(logBase)) return direct;
  // An intermediate power or sum can overflow a Number engine while the scaled price fits.
  // Combine the factors in log10 space so only the final amount has to be representable.
  const logGrowth = Math.log10(growth);
  const logSum = Number.isFinite(sumNumber) ? Math.log10(sumNumber) : count * logGrowth - Math.log10(growth - 1);
  return pow10(E, logBase + start * logGrowth + logSum);
}

/** A non-negative integer count from vars. A missing or malformed value is 0. */
export function countOf(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/** Engine amount from a vars string. A missing value is zero. */
export function stockOf<N>(E: Engine<N>, raw: unknown): N {
  if (typeof raw === "string" && raw.length > 0) return E.from(raw);
  if (typeof raw === "number" && Number.isFinite(raw)) return E.from(raw);
  return E.zero();
}

export function minAmount<N>(E: Engine<N>, a: N, b: N): N {
  return E.cmp(a, b) <= 0 ? a : b;
}

export function maxAmount<N>(E: Engine<N>, a: N, b: N): N {
  return E.cmp(a, b) >= 0 ? a : b;
}

/** Bulk sizes offered by built-in buy actions, clipped to the levels left under a cap. */
export function bulkSizes(remaining: number): number[] {
  return [1, 10, 25, 100].filter((size) => size <= remaining);
}

/**
 * Quote each size in ascending order, stopping at the first optional size (above 1) whose quote leaves the
 * engine's finite range. Such a purchase could never be paid from a finite wallet, so a big-number engine would
 * list it as unaffordable; dropping it keeps a representable single purchase from aborting the run.
 * A size-1 quote out of range still throws `BuiltinModelRangeError`, as `cost` does.
 */
export function quoteBulkSizes<Q>(sizes: readonly number[], quote: (size: number) => Q): Q[] {
  const quotes: Q[] = [];
  for (const size of sizes) {
    try {
      quotes.push(quote(size));
    } catch (error) {
      if (size > 1 && error instanceof BuiltinModelRangeError) break;
      throw error;
    }
  }
  return quotes;
}

export type SoftCapSpec = Readonly<{
  kind: "pow" | "sqrt" | "log";
  startsAt: string;
  strength?: number;
}>;

export const softCapSchema = z.object({
  kind: z.enum(["pow", "sqrt", "log"]).default("pow"),
  startsAt: positiveAmount("softCap.startsAt"),
  strength: z.number().finite().positive().max(1).optional(),
});

/**
 * Income above `startsAt` is compressed. Below or at the start, income is unchanged.
 * - pow: S * (x/S)^strength (default strength 0.5)
 * - sqrt: S * (x/S)^0.5
 * - log: S * (1 + strength * ln(x/S)) (default strength 1)
 * The ratio is read in log10 space, so a big-number engine keeps a value beyond the Number range.
 */
export function applySoftCap<N>(E: Engine<N>, raw: N, cap: SoftCapSpec | undefined, startsAt: N | undefined): N {
  if (!cap || startsAt === undefined) return raw;
  if (E.cmp(raw, startsAt) < 0) return raw;
  // `cmp` reads amounts within its absolute epsilon (1e-12 by default) as equal, so order income near a tiny
  // `startsAt` by the log10 ratio instead. Income is non-negative here.
  const ratioLog10 = E.absLog10(raw) - E.absLog10(startsAt);
  if (!(ratioLog10 > 0)) return raw;
  if (cap.kind === "log") {
    const strength = cap.strength ?? 1;
    return E.mul(startsAt, 1 + strength * ratioLog10 * Math.LN10);
  }
  const exponent = cap.kind === "sqrt" ? 0.5 : (cap.strength ?? 0.5);
  const direct = E.mulN(startsAt, pow10(E, exponent * ratioLog10));
  if (E.isFinite(direct)) return direct;
  // (x/S)^strength can leave a Number engine's range while S * (x/S)^strength fits, so add the logs instead.
  return pow10(E, E.absLog10(startsAt) + exponent * ratioLog10);
}

/** A Standard Schema that reads a missing params or vars object as `{}`, the way `create` does. */
export function optionalObjectSchema<T>(schema: z.ZodType<T>): StandardSchema<T> {
  return zodStandardSchema(z.preprocess((value) => value ?? {}, schema) as unknown as z.ZodType<T>);
}

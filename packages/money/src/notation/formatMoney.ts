import type { Engine } from "../engine/types";
import type { Money } from "../money/types";
import { alphaInfiniteSuffix, type Suffixer } from "./suffixer";

export type FormatMoneyOptions = Readonly<{
  suffix?: Suffixer;
  /** Significant digits of the mantissa. An integer from 1 to 100. Defaults to 3. */
  significantDigits?: number;
  showUnit?: boolean;
  trimTrailingZeros?: boolean;
}>;

/** Highest group index the suffixer can name, or `Infinity` when it never runs out. */
function maxSuffixGroup(suffix: Suffixer | undefined): number {
  if (suffix?.kind !== "table") return Infinity;
  return Math.max(0, suffix.table.length - 1);
}

function suffixAt(suffix: Suffixer | undefined, index: number): string {
  if (index <= 0) return "";
  if (!suffix) return alphaInfiniteSuffix(index, 2);
  if (suffix.kind === "table") return suffix.table[index] ?? "";
  return alphaInfiniteSuffix(index, suffix.minLen ?? 2);
}

/** Trim zeros of the fraction only, keeping any exponent part (`1.50e-7` -> `1.5e-7`). */
function trimZeros(n: string): string {
  const e = n.search(/e/i);
  const head = e < 0 ? n : n.slice(0, e);
  const tail = e < 0 ? "" : n.slice(e);
  if (!head.includes(".")) return n;
  return head.replace(/\.0+$/, "").replace(/(\.\d*?[1-9])0+$/, "$1") + tail;
}

function assertSignificantDigits(digits: number): void {
  if (!Number.isInteger(digits) || digits < 1 || digits > 100) {
    throw new RangeError(`significantDigits must be an integer from 1 to 100 (received: ${digits})`);
  }
}

/** A positive decimal `d1.d2d3… × 10^exp`. `digits` starts with a nonzero digit and has no trailing zero. */
type DecimalParts = Readonly<{ digits: string; exp: number }>;

const DECIMAL_TEXT = /^[+-]?(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;

/** Drop trailing `char`s with a loop: `/0+$/` backtracks polynomially on long runs of zeros. */
function trimEnd(text: string, char: string): string {
  let end = text.length;
  while (end > 0 && text.charAt(end - 1) === char) end -= 1;
  return text.slice(0, end);
}

/** Read plain or exponent decimal text. Zero, non-decimal text, and an unsafe exponent give `undefined`. */
function decimalParts(text: string): DecimalParts | undefined {
  const match = DECIMAL_TEXT.exec(text.trim());
  if (!match) return undefined;
  const whole = match[1] ?? "";
  const all = whole + (match[2] ?? "");
  const lead = all.search(/[1-9]/);
  if (lead < 0) return undefined;
  const exp = whole.length - 1 - lead + Number(match[3] ?? "0");
  if (!Number.isSafeInteger(exp)) return undefined;
  return { digits: trimEnd(all.slice(lead), "0"), exp };
}

function partsText(parts: DecimalParts, negative: boolean): string {
  const fraction = parts.digits.length > 1 ? `.${parts.digits.slice(1)}` : "";
  return `${negative ? "-" : ""}${parts.digits.charAt(0)}${fraction}e${parts.exp}`;
}

function mantissaOf<N>(E: Engine<N>, amount: N, exponent: number): number {
  return E.toNumber(E.divN(amount, E.from(`1e${exponent}`)));
}

/** True when the engine reads `parts` back as `amount`: same text and same normalized mantissa. */
function readsBack<N>(E: Engine<N>, amount: N, parts: DecimalParts, exponent: number, mantissa: number): boolean {
  try {
    const value = E.from(partsText(parts, mantissa < 0));
    return E.toString(value) === E.toString(amount) && mantissaOf(E, value, exponent) === mantissa;
  } catch {
    return false;
  }
}

/**
 * The amount's magnitude as decimal digits. The engine's own text is the default reading; on the
 * Number engine it is the shortest round-trip decimal. break_infinity prints `999500` as
 * `999499.9999999999` but holds the mantissa `9.995`, so the normalized mantissa
 * `amount / 10^floor(absLog10)` is read too. It wins only when it is shorter and the engine reads it
 * back as the same value. Division can drop digits (`999.4999999999999 / 100` is `9.995` on Number),
 * and such a reading names a different value. Both engines then round the same decimal instead of
 * whichever binary neighbour their arithmetic produced.
 */
function amountParts<N>(E: Engine<N>, amount: N, absLog10: number): DecimalParts | undefined {
  const fromText = decimalParts(E.toString(amount));
  const exponent = Math.floor(absLog10);
  if (!Number.isSafeInteger(exponent)) return fromText;
  const mantissa = mantissaOf(E, amount, exponent);
  const read = Number.isFinite(mantissa) ? decimalParts(String(mantissa)) : undefined;
  if (!read || !Number.isSafeInteger(read.exp + exponent)) return fromText;
  const fromMantissa: DecimalParts = { digits: read.digits, exp: read.exp + exponent };
  if (!fromText) return fromMantissa;
  if (fromMantissa.digits.length >= fromText.digits.length) return fromText;
  return readsBack(E, amount, fromMantissa, exponent, mantissa) ? fromMantissa : fromText;
}

/** Round to `digits` significant digits, half away from zero. A carry such as `9.995 -> 10.0` raises `exp`. */
function roundParts(parts: DecimalParts, digits: number): DecimalParts {
  if (parts.digits.length <= digits) return parts;
  const head = parts.digits.slice(0, digits);
  if (parts.digits.charAt(digits) < "5") return { digits: trimEnd(head, "0"), exp: parts.exp };
  const kept = trimEnd(head, "9");
  if (kept === "") return { digits: "1", exp: parts.exp + 1 };
  const last = Number(kept.charAt(kept.length - 1)) + 1;
  return { digits: `${kept.slice(0, -1)}${last}`, exp: parts.exp };
}

/**
 * Write `digits × 10^exp` with exactly `significant` digits, like `toPrecision`, but stay plain from
 * 1e-6 up to 1e21. `toPrecision` alone renders `150` with 2 digits as `1.5e+2`.
 */
function renderParts(parts: DecimalParts, significant: number): string {
  const padded = parts.digits.padEnd(significant, "0");
  const { exp } = parts;
  if (exp < -6 || exp >= 21) {
    const fraction = padded.length > 1 ? `.${padded.slice(1)}` : "";
    return `${padded.charAt(0)}${fraction}e${exp < 0 ? "-" : "+"}${Math.abs(exp)}`;
  }
  if (exp < 0) return `0.${"0".repeat(-exp - 1)}${padded}`;
  if (exp + 1 >= padded.length) return padded.padEnd(exp + 1, "0");
  return `${padded.slice(0, exp + 1)}.${padded.slice(exp + 1)}`;
}

export function formatMoney<N, U extends string>(
  E: Engine<N>,
  money: Money<N, U>,
  opts?: FormatMoneyOptions,
): string {
  const digits = opts?.significantDigits ?? 3;
  assertSignificantDigits(digits);
  const showUnit = opts?.showUnit ?? true;
  const trim = opts?.trimTrailingZeros ?? true;

  const amount = money.amount;
  const absLog10 = E.absLog10(amount);
  const parts = Number.isFinite(absLog10) ? amountParts(E, amount, absLog10) : undefined;

  if (!parts) {
    const raw = E.toString(amount);
    return showUnit ? `${raw} ${money.unit.code}` : raw;
  }

  // The sign comes from the value itself, not from `cmp`, whose tolerance would print -1e-13 as 1e-13.
  const negative = E.toString(amount).startsWith("-");

  // Round before choosing the group, so a carry lands in the next suffix: 999.95 with 3 digits is 1aa.
  const rounded = roundParts(parts, digits);
  const group = Math.min(maxSuffixGroup(opts?.suffix), Math.max(0, Math.floor(rounded.exp / 3)));
  let left = renderParts({ digits: rounded.digits, exp: rounded.exp - group * 3 }, digits);

  if (trim) left = trimZeros(left);

  const suffix = suffixAt(opts?.suffix, group);
  const raw = `${negative ? "-" : ""}${left}${suffix}`;

  return showUnit ? `${raw} ${money.unit.code}` : raw;
}

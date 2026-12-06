/**
 * Display policy for decimal values in human-facing output (`--format md`).
 *
 * The number engine serializes amounts with `String(n)`, the shortest text that
 * round-trips to the same IEEE-754 double. That is why JSON shows values such as
 * `"81276.59999999998"`: it is the exact value the run produced, not a
 * formatting bug. JSON, CSV, replay artifacts, and saved state keep that
 * lossless text because resume, replay verification, and hashes depend on it.
 *
 * Markdown is read by people, so it rounds plain decimal values to
 * {@link DISPLAY_SIGNIFICANT_DIGITS} significant digits and drops trailing zeros.
 * Integers, exponent or engine-specific text (for example break_infinity
 * `"1.5e300"`), and non-numeric strings are left unchanged.
 */
export const DISPLAY_SIGNIFICANT_DIGITS = 12;

const PLAIN_DECIMAL = /^-?\d+\.\d+$/;

function roundNumber(value: number): number {
  if (!Number.isFinite(value) || Number.isInteger(value)) return value;
  return Number(value.toPrecision(DISPLAY_SIGNIFICANT_DIGITS));
}

/** Round one scalar for display. Anything that is not a plain finite decimal is returned as is. */
export function displayDecimal(value: unknown): unknown {
  if (typeof value === "number") return roundNumber(value);
  if (typeof value !== "string" || !PLAIN_DECIMAL.test(value)) return value;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return value;
  // Keep the authored text when rounding would not change it (no float residue).
  const rounded = roundNumber(parsed);
  return rounded === parsed ? value : String(rounded);
}

/** Apply {@link displayDecimal} to every scalar in a JSON-like value. */
export function displayDecimals(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(displayDecimals);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, displayDecimals(item)]));
  }
  return displayDecimal(value);
}

/**
 * A plain decimal token in running text: not inside a word, a version, or an exponent. A unit suffix such as
 * `12.5s` may follow it.
 */
const DECIMAL_TOKEN = /(?<![\w.\-+])-?\d+\.\d+(?![\d.]|[eE][+-]?\d)/g;

/**
 * Apply {@link displayDecimal} to plain decimals in a Markdown document that a command already formatted.
 * Fenced code blocks and inline code spans are copied as written: they hold lossless JSON or authored values.
 */
export function displayDecimalsInMarkdown(markdown: string): string {
  let fenced = false;
  return markdown.split("\n").map((line) => {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      return line;
    }
    if (fenced) return line;
    // Odd parts sit inside inline code spans.
    return line.split(/(`+[^`]*`+)/).map((part, index) =>
      index % 2 === 1 ? part : part.replace(DECIMAL_TOKEN, (token) => String(displayDecimal(token)))).join("");
  }).join("\n");
}

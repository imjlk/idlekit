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
  // An open fence closes only on a line of the same character, at least as long, with nothing after it.
  let fence: Readonly<{ char: string; length: number }> | null = null;
  const out: string[] = [];
  // Lines of one paragraph or list item. An inline code span may continue across their line breaks.
  let block: string[] = [];
  const flush = () => {
    if (block.length === 0) return;
    out.push(displayDecimalsInInline(block.join("\n")));
    block = [];
  };
  for (const line of markdown.split("\n")) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1]![0] === fence.char && marker[1]!.length >= fence.length && marker[2]!.trim() === "") fence = null;
      out.push(line);
      continue;
    }
    // A backtick fence's info string cannot contain a backtick; such a line is inline code instead.
    if (marker && !(marker[1]![0] === "`" && marker[2]!.includes("`"))) {
      flush();
      fence = { char: marker[1]![0]!, length: marker[1]!.length };
      out.push(line);
      continue;
    }
    // A span never crosses a blank line, a heading, or a table row, and a list item starts a new block.
    if (line.trim() === "" || /^ {0,3}(#{1,6}(\s|$)|\|)/.test(line)) {
      flush();
      out.push(line.trim() === "" ? line : displayDecimalsInInline(line));
      continue;
    }
    if (/^\s*([-*+]|\d{1,9}[.)])(\s|$)/.test(line)) flush();
    block.push(line);
  }
  flush();
  return out.join("\n");
}

function displayDecimalsInInline(text: string): string {
  return inlineSegments(text).map((segment) => (segment.code ? segment.text : displayDecimalsInText(segment.text))).join("");
}

/**
 * Split a block of text into text and inline code spans. A span opens on a run of N backticks and closes on the next run
 * of exactly N; a run with no match is plain text, as in CommonMark.
 */
function inlineSegments(line: string): { text: string; code: boolean }[] {
  const segments: { text: string; code: boolean }[] = [];
  let text = "";
  let i = 0;
  while (i < line.length) {
    if (line[i] !== "`") {
      text += line[i];
      i += 1;
      continue;
    }
    let run = i;
    while (line[run] === "`") run += 1;
    const width = run - i;
    let close = -1;
    for (let j = run; j < line.length;) {
      if (line[j] !== "`") {
        j += 1;
        continue;
      }
      let end = j;
      while (line[end] === "`") end += 1;
      if (end - j === width) {
        close = end;
        break;
      }
      j = end;
    }
    if (close < 0) {
      text += line.slice(i, run);
      i = run;
      continue;
    }
    if (text) segments.push({ text, code: false });
    segments.push({ text: line.slice(i, close), code: true });
    text = "";
    i = close;
  }
  if (text) segments.push({ text, code: false });
  return segments;
}

/** Round plain decimals in running text. A whitespace-delimited token with a path separator is kept as written. */
function displayDecimalsInText(text: string): string {
  return text.split(/(\s+)/).map((chunk) =>
    /[/\\]/.test(chunk) ? chunk : chunk.replace(DECIMAL_TOKEN, (token) => String(displayDecimal(token)))).join("");
}

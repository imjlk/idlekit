import { describe, expect, it } from "bun:test";
import { displayDecimal, displayDecimals, displayDecimalsInMarkdown } from "./displayNumber";
import { renderOutput } from "./writeOutput";

describe("display decimal policy", () => {
  it("rounds float residue in plain decimal strings and numbers", () => {
    expect(displayDecimal("214545.80000000002")).toBe("214545.8");
    expect(displayDecimal("81276.59999999998")).toBe("81276.6");
    expect(displayDecimal(0.1 + 0.2)).toBe(0.3);
    expect(displayDecimal("-0.30000000000000004")).toBe("-0.3");
  });

  it("leaves integers, short decimals, exponent text, and non-numeric strings unchanged", () => {
    for (const value of ["0", "1200", "0.5", "3198.25", "1.5e300", "1e+21", "Infinity", "NaN", "1.4.0", "simulate-r5vghb", "8b49edd0"]) {
      expect(displayDecimal(value)).toBe(value);
    }
    expect(displayDecimal(42)).toBe(42);
    expect(displayDecimal(null)).toBe(null);
    expect(displayDecimal(true)).toBe(true);
  });

  it("walks nested values", () => {
    expect(displayDecimals({ a: ["214545.80000000002", { b: 0.1 + 0.2 }], c: "x" })).toEqual({ a: ["214545.8", { b: 0.3 }], c: "x" });
  });

  it("applies to markdown only; json and csv stay lossless", () => {
    const rows = [{ horizon: "7d", endNetWorth: "214545.80000000002" }];
    expect(renderOutput("md", rows)).toContain("| 7d | 214545.8 |");
    expect(renderOutput("json", rows)).toContain("214545.80000000002");
    expect(renderOutput("csv", rows)).toContain("214545.80000000002");
  });

  it("applies to preformatted markdown outside code", () => {
    const md = [
      "| Metric | A | B |",
      "| endMoney | 102.29779266395985 | -0.30000000000000004 |",
      "- Gap: 12.000000000000002s, ratio 0.5, at 2026-12-06T12:32:50.931999999Z, v1.4.0, path /tmp/a1.123456789012345/x",
      "- Setting: ` 0.30000000000000004 `",
      "```json",
      "{ \"endMoney\": \"102.29779266395985\" }",
      "```",
    ].join("\n");
    const shown = displayDecimalsInMarkdown(md);
    expect(shown).toContain("| endMoney | 102.297792664 | -0.3 |");
    expect(shown).toContain("- Gap: 12s, ratio 0.5, at 2026-12-06T12:32:50.931999999Z, v1.4.0, path /tmp/a1.123456789012345/x");
    expect(shown).toContain("` 0.30000000000000004 `");
    expect(shown).toContain("\"102.29779266395985\"");
    expect(renderOutput("md", "| x | 81276.59999999998 |")).toBe("| x | 81276.6 |");
  });

  it("keeps paths, nested fences, and multi-backtick code spans as written", () => {
    const paths = "- svg: /tmp/3.14159265358979/out.svg, win: C:\\runs\\0.30000000000000004\\a.md, rel 3.14159265358979/x, value 0.30000000000000004";
    expect(displayDecimalsInMarkdown(paths)).toBe(
      "- svg: /tmp/3.14159265358979/out.svg, win: C:\\runs\\0.30000000000000004\\a.md, rel 3.14159265358979/x, value 0.3",
    );
    const nested = ["````md", "```", "0.30000000000000004", "```", "````", "after 0.30000000000000004"].join("\n");
    expect(displayDecimalsInMarkdown(nested)).toBe(
      ["````md", "```", "0.30000000000000004", "```", "````", "after 0.3"].join("\n"),
    );
    const tilde = ["~~~", "```", "0.30000000000000004", "~~~", "0.30000000000000004"].join("\n");
    expect(displayDecimalsInMarkdown(tilde).split("\n")).toEqual(["~~~", "```", "0.30000000000000004", "~~~", "0.3"]);
    const spans = "- A: ``x`1.23456789012345`` and `0.30000000000000004` then 0.30000000000000004 and ` unclosed 0.30000000000000004";
    expect(displayDecimalsInMarkdown(spans)).toBe(
      "- A: ``x`1.23456789012345`` and `0.30000000000000004` then 0.3 and ` unclosed 0.3",
    );
  });

  it("keeps an inline code span that continues across line breaks within one block", () => {
    const span = ["`value", "0.30000000000000004", "`"].join("\n");
    expect(displayDecimalsInMarkdown(span)).toBe(span);
    const paragraph = ["Set ``a", "0.30000000000000004`` then", "0.30000000000000004"].join("\n");
    expect(displayDecimalsInMarkdown(paragraph)).toBe(["Set ``a", "0.30000000000000004`` then", "0.3"].join("\n"));
  });

  it("does not pair backticks across a blank line, a list item, a heading, or a table row", () => {
    const blank = ["` open", "", "0.30000000000000004 `"].join("\n");
    expect(displayDecimalsInMarkdown(blank)).toBe(["` open", "", "0.3 `"].join("\n"));
    const list = ["- ` open", "- 0.30000000000000004 `"].join("\n");
    expect(displayDecimalsInMarkdown(list)).toBe(["- ` open", "- 0.3 `"].join("\n"));
    const heading = ["## ` open", "0.30000000000000004 `"].join("\n");
    expect(displayDecimalsInMarkdown(heading)).toBe(["## ` open", "0.3 `"].join("\n"));
    const table = ["| ` a | 0.30000000000000004 |", "| b ` | 0.30000000000000004 |"].join("\n");
    expect(displayDecimalsInMarkdown(table)).toBe(["| ` a | 0.3 |", "| b ` | 0.3 |"].join("\n"));
  });
});

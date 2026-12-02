import { describe, expect, it } from "bun:test";
import { renderCompareMarkdown, renderScenarioSettings } from "./renderCompare";

describe("scenario setting differences", () => {
  it("preserves exact values, array positions and literal property names", () => {
    const a = { meta: { title: "baseline" }, model: { params: { "a~/b": ["1e400", null], "pipe|key": "x`|y" } } };
    const b = { meta: { title: "variant" }, model: { params: { "pipe|key": "x", "a~/b": ["2e400", false, {}] } } };
    const report = renderScenarioSettings(a, b).join("\n");
    expect(report).toContain("| ` /model/params/a~0~1b/0 ` | ` \"1e400\" ` | ` \"2e400\" ` |");
    expect(report).toContain("| ` /model/params/a~0~1b/1 ` | ` null ` | ` false ` |");
    expect(report).toContain("| ` /model/params/a~0~1b/2 ` | *absent* | ` {} ` |");
    expect(report).toContain("| ` /model/params/pipe\\|key ` | `` \"x`\\|y\" `` | ` \"x\" ` |");
    expect(report).not.toContain("/meta");
    expect(renderScenarioSettings(b, a).join("\n")).toContain("| ` {} ` | *absent* |");
  });

  it("ignores descriptive metadata and object key order while comparing explicit inputs", () => {
    const a = { meta: { title: "A" }, model: { params: { price: "16", count: 2 } } };
    const b = { model: { params: { count: 2, price: "16" } }, meta: { title: "B" } };
    expect(renderScenarioSettings(a, b).join("\n")).toContain("settings match before command-line overrides");
    expect(renderScenarioSettings(a, { model: { params: { price: 16 } } }).join("\n")).toContain("| ` \"16\" ` | ` 16 ` |");
  });

  it("marks a truncated table only when additional settings differ", () => {
    const inputs = (count: number) => ({ model: { params: Array<number>(count).fill(1) } });
    const full = renderScenarioSettings({}, inputs(30)).join("\n");
    expect(full).toContain("/model/params/29");
    expect(full).not.toContain("additional differences");
    const truncated = renderScenarioSettings({}, inputs(31)).join("\n");
    expect(truncated).toContain("/model/params/29");
    expect(truncated).not.toContain("/model/params/30");
    expect(truncated).toContain("Showing the first 30 changed settings");
  });
});

describe("comparison Markdown", () => {
  it("exposes opposing metric preferences and preserves warnings", () => {
    const rows = [
      { metric: "endNetWorth", better: "a", measured: { a: { endNetWorth: "200" }, b: { endNetWorth: "100" } }, insights: { warnings: ["different horizons"] } },
      { metric: "maxNoRewardGapSec", better: "b", measured: { a: { maxNoRewardGapSec: 20 }, b: { maxNoRewardGapSec: 5 } } },
      { metric: "timeToMilestone", better: "tie", measured: { a: { timeToMilestone: 86401 }, b: { timeToMilestone: 86401 } } },
    ];
    const before = JSON.stringify(rows);
    const report = renderCompareMarkdown({ aPath: "a|scenario.json", bPath: "b.json", results: rows });
    expect(report).toContain("| endNetWorth | 200 | 100 | higher | A |");
    expect(report).toContain("| maxNoRewardGapSec | 20s | 5s | lower | B |");
    expect(report).toContain("A is preferred on: endNetWorth");
    expect(report).toContain("B is preferred on: maxNoRewardGapSec");
    expect(report).toContain("different horizons");
    expect(report).toContain("not an observed milestone time");
    expect(report).toContain("a|scenario.json");
    expect(report).not.toContain("a\\|scenario.json");
    expect(JSON.stringify(rows)).toBe(before);
    expect(report).toContain("## Choosing between scenarios");
    expect(report).toContain("selected metrics prefer different scenarios");
    expect(report).toContain("metric that matches the design intent");
  });

  it("renders missing measurements and decisions as unavailable", () => {
    const report = renderCompareMarkdown({ aPath: "a.json", bPath: "b.json", results: [{ metric: "endMoney" }] });
    expect(report).toContain("| endMoney | n/a | n/a | higher | undetermined |");
    expect(report).toContain("Resolve undetermined measurements or decisions");
  });

  it("labels reached ETA strings with seconds while retaining unreachable labels", () => {
    const report = renderCompareMarkdown({ aPath: "a.json", bPath: "b.json", results: [{
      metric: "etaToTargetWorth", better: "a",
      measured: { a: { etaToTargetWorth: "120" }, b: { etaToTargetWorth: "unreachable" } },
    }] });
    expect(report).toContain("| etaToTargetWorth | 120s | unreachable | lower | A |");
  });

  it("shows each comparable driver's note once, including when other results repeat it", () => {
    const dropped = { key: "droppedRate", winner: "a", summary: "A wastes less income to dropped ticks." };
    const visible = { key: "visibleChangesPerMinute", winner: "b", summary: "B changes the visible progression number more often during active play." };
    const insights = { improved: ["A has lower droppedRate (0.0000)"], regressed: ["B has higher droppedRate (0.5000)"] };
    const args = { aPath: "a.json", bPath: "b.json", results: [
      { metric: "droppedRate", better: "a", measured: { a: { droppedRate: 0 }, b: { droppedRate: 0.5 } }, insights: { ...insights, drivers: [dropped] } },
      { metric: "visibleChangesPerMinute", better: "b", measured: { a: { visibleChangesPerMinute: 1 }, b: { visibleChangesPerMinute: 2 } }, insights: { ...insights, drivers: [dropped, visible] } },
    ] };
    const flagged = renderCompareMarkdown({ ...args, warnings: [{ code: "economy-duration", metrics: ["droppedRate"], message: "different durations" }] });
    expect(flagged).not.toMatch(/has (lower|higher) droppedRate|wastes less income/);
    expect(flagged).toContain(visible.summary);
    expect(flagged).toContain("different durations");
    const matched = renderCompareMarkdown(args);
    expect(matched.split(dropped.summary)).toHaveLength(2);
    expect(matched).toContain(visible.summary);
    const designOnly = renderCompareMarkdown({ ...args, results: args.results.slice(1) });
    expect(designOnly).toContain(visible.summary);
    expect(designOnly).not.toContain(dropped.summary);
  });

  it("distinguishes tied, decisive, undetermined, and empty selections without recalculating money", () => {
    const report = (rows: Record<string, unknown>[]) => renderCompareMarkdown({ aPath: "a.json", bPath: "b.json", results: rows });
    const tie = { metric: "endMoney", better: "tie", measured: { a: { endMoney: "1e400" }, b: { endMoney: "1e400" } } };
    expect(report([tie])).toContain("All selected metrics tie");
    expect(report([tie])).not.toContain("Resolve undetermined");
    const decisive = { ...tie, better: "b", measured: { a: { endMoney: "1e400" }, b: { endMoney: "2e400" } } };
    const before = JSON.stringify(decisive);
    expect(report([decisive])).toContain("B is preferred on the selected decisive metrics");
    expect(report([decisive])).toContain("1e400 | 2e400");
    expect(report([decisive, { metric: "unknown", better: "unsupported" }])).toContain("Resolve undetermined measurements or decisions");
    expect(report([{ metric: "endMoney", better: { toString: "a" } }])).toContain("Resolve undetermined measurements or decisions");
    expect(JSON.stringify(decisive)).toBe(before);
    expect(report([])).toContain("Select intent-relevant metrics with available measurements and decisions");
    expect(report([])).not.toContain("All selected metrics tie");
  });
});

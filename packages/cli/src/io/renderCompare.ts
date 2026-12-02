import { buildCompareKpiRows, type CompareKpiRow } from "@idlekit/core";
import { compareDecisionHints, renderDecisionHints, type CompareWarning } from "../lib/decisionHints";
function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

function plain(value: unknown): string {
  if (typeof value !== "string" && (typeof value !== "number" || !Number.isFinite(value))) return "n/a";
  return String(value).replace(/[\r\n]+/g, " ");
}

function cell(value: unknown): string {
  return plain(value).replaceAll("|", "\\|");
}

function inlineCode(value: string): string {
  const text = plain(value);
  const ticks = "`".repeat(Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length)) + 1);
  return `${ticks} ${text} ${ticks}`;
}

/** Keep the measured values in reports and charts and withhold rankings for flagged KPIs. */
export function compareReportKpis(results: readonly Record<string, unknown>[], flagged: ReadonlySet<string>): CompareKpiRow[] {
  return buildCompareKpiRows(results).map((row) => flagged.has(row.metric) ? { ...row, better: "undetermined" } : row);
}

export function renderCompareMarkdown(args: {
  aPath: string;
  bPath: string;
  results: readonly Record<string, unknown>[];
  milestoneKey?: string;
  warnings?: readonly CompareWarning[];
}): string {
  const warnings = args.warnings ?? [];
  const flagged = new Set(warnings.flatMap((warning) => warning.metrics));
  const rows = compareReportKpis(args.results, flagged);
  const lines = [
    "# Scenario Comparison", "",
    `- A: ${inlineCode(args.aPath)}`, `- B: ${inlineCode(args.bPath)}`,
    ...(args.milestoneKey ? [`- Milestone key: ${inlineCode(args.milestoneKey)}`] : []),
    "", "| Metric | A | B | Preference | Better on this metric |",
    "| --- | --- | --- | --- | --- |",
  ];
  const preferences: Record<"a" | "b", string[]> = { a: [], b: [] };
  for (const row of rows) {
    const seconds = ["etaToTargetWorth", "timeToMilestone", "maxNoRewardGapSec"].includes(row.metric);
    const value = (item: string | null) => seconds && item !== null && Number.isFinite(Number(item))
      ? `${cell(item)}s` : cell(item);
    const better = row.better === "a" || row.better === "b" ? row.better.toUpperCase() : row.better;
    lines.push(`| ${cell(row.metric)} | ${value(row.a)} | ${value(row.b)} | ${row.preference} | ${better} |`);
    if (row.better === "a" || row.better === "b") preferences[row.better].push(row.metric);
  }
  lines.push("", "## Strategy tradeoffs", "");
  for (const side of ["a", "b"] as const) {
    if (preferences[side].length) lines.push(`- ${side.toUpperCase()} is preferred on: ${preferences[side].map(plain).join(", ")}.`);
  }
  if (!preferences.a.length && !preferences.b.length) {
    lines.push(flagged.size ? "- The available measurements do not establish a preference." : "- The selected metrics do not prefer either scenario.");
  }
  lines.push("- Each preference applies to its metric. Assess the costs and benefits across the full bundle before choosing a strategy.");
  const notes = new Set(warnings.map((warning) => `warnings: ${plain(warning.message)}`));
  for (const result of args.results) {
    const insights = record(result.insights);
    for (const kind of ["improved", "regressed", "warnings"] as const) {
      if (kind !== "warnings" && flagged.has(String(result.metric))) continue;
      const entries = insights[kind];
      if (Array.isArray(entries)) {
        for (const entry of entries) {
          if (typeof entry === "string") notes.add(`${kind}: ${plain(entry)}`);
        }
      }
    }
  }
  if (notes.size) lines.push("", "## Comparison notes", "", ...[...notes].map((note) => `- ${note}`));
  if (args.results.some((result) => result.metric === "timeToMilestone")) {
    lines.push("- Time-to-milestone scores can include an unreached penalty beyond the session horizon; that penalty is not an observed milestone time.");
  }
  lines.push("", "## Choosing between scenarios", "");
  if (flagged.size) {
    lines.push(`- Check the run conditions for ${[...flagged].map(plain).join(", ")} before choosing between A and B.`);
  } else if (preferences.a.length && preferences.b.length) {
    lines.push("- The selected metrics prefer different scenarios. Choose the metric that matches the design intent and inspect the opposing cost before deciding.");
  } else if (preferences.a.length || preferences.b.length) {
    const side = preferences.a.length ? "A" : "B";
    lines.push(`- ${side} is preferred on the selected decisive metrics. Check unselected costs and benefits before choosing the full strategy.`);
  } else if (rows.length && rows.every((row) => row.better === "tie")) {
    lines.push("- All selected metrics tie. Use another intent-relevant measurement to distinguish the scenarios.");
  } else {
    lines.push("- Select intent-relevant metrics with available measurements and decisions before choosing a scenario.");
  }
  if (rows.some((row) => row.better === "undetermined" && !flagged.has(row.metric))) {
    lines.push("- Resolve undetermined measurements or decisions before relying on those metrics.");
  }
  lines.push("- For a strategy comparison, use matching horizons, initial states, session patterns, and seed policies to interpret the measured differences.");
  lines.push(
    "",
    ...renderDecisionHints(
      compareDecisionHints({ rows, warnings }),
      { verify: flagged.size
        ? "Use the measurements in Comparison notes to check the next run."
        : "Use `idk experiment` to test the effect of an individual parameter." },
    ),
  );
  return `${lines.join("\n")}\n`;
}

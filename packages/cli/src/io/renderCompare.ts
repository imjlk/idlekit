import { buildCompareKpiRows, type CompareKpiRow } from "@idlekit/core";
import { compareDecisionHints, renderDecisionHints, type CompareWarning } from "../lib/decisionHints";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
  const longest = (text.match(/`+/g) ?? []).reduce((max, run) => Math.max(max, run.length), 0);
  const ticks = "`".repeat(longest + 1);
  return `${ticks} ${text} ${ticks}`;
}

type SettingChange = { path: string; a: unknown; b: unknown };

function* changedSettings(path: string, a: unknown, b: unknown): Generator<SettingChange> {
  if (a === b) return;
  if ((Array.isArray(a) || a === undefined) && (Array.isArray(b) || b === undefined)) {
    const length = Math.max(a?.length ?? 0, b?.length ?? 0);
    if (length > 0 || (a !== undefined && b !== undefined)) {
      for (let i = 0; i < length; i++) yield* changedSettings(`${path}/${i}`, a?.[i], b?.[i]);
      return;
    }
  } else if ((isRecord(a) || a === undefined) && (isRecord(b) || b === undefined)) {
    const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
    if (path === "") keys.delete("meta");
    if (keys.size > 0 || (a !== undefined && b !== undefined)) {
      for (const key of [...keys].sort()) {
        const segment = key.replaceAll("~", "~0").replaceAll("/", "~1");
        yield* changedSettings(
          `${path}/${segment}`,
          a && Object.hasOwn(a, key) ? a[key] : undefined,
          b && Object.hasOwn(b, key) ? b[key] : undefined,
        );
      }
      return;
    }
  }
  // An absent empty container or a change of type is a difference at this path.
  yield { path, a, b };
}

/** Capture the authored settings before compiling models or applying CLI overrides. */
export function renderScenarioSettings(a: Record<string, unknown>, b: Record<string, unknown>): string[] {
  const limit = 30;
  const rows: string[] = [];
  let more = false;
  const valueCell = (value: unknown) => value === undefined ? "*absent*"
    : inlineCode(cell(typeof value === "number" ? String(value) : JSON.stringify(value)));
  for (const change of changedSettings("", a, b)) {
    if (rows.length === limit) {
      more = true;
      break;
    }
    const path = JSON.stringify(change.path).slice(1, -1);
    rows.push(`| ${inlineCode(cell(path))} | ${valueCell(change.a)} | ${valueCell(change.b)} |`);
  }
  const lines = ["", "## Changed scenario settings", ""];
  if (!rows.length) return [...lines, "The scenario settings match before command-line overrides. Descriptive metadata is omitted."];
  lines.push("Input values before command-line overrides. To measure the effect of one change, vary that setting on its own.",
    "", "| Setting | A | B |", "| --- | --- | --- |", ...rows);
  if (more) lines.push("", `Showing the first ${limit} changed settings. The input files contain additional differences.`);
  return lines;
}

/** Keep the measured values in reports and charts and withhold rankings for flagged KPIs. */
export function compareReportKpis(results: readonly Record<string, unknown>[], flagged: ReadonlySet<string>): CompareKpiRow[] {
  return buildCompareKpiRows(results).map((row) => flagged.has(row.metric) ? { ...row, better: "undetermined" } : row);
}

export function renderCompareMarkdown(args: {
  aPath: string;
  bPath: string;
  settingsLines?: readonly string[];
  results: readonly Record<string, unknown>[];
  milestoneKey?: string;
  warnings?: readonly CompareWarning[];
  /** Fewest seeded runs behind a selected metric on either side. */
  samples?: number;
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
  if (args.settingsLines) lines.push(...args.settingsLines);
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
    const insights = result.insights;
    if (!isRecord(insights)) continue;
    // Drivers carry their own metric even when several results share the same insight.
    if (Array.isArray(insights.drivers)) {
      for (const driver of insights.drivers) {
        if (!isRecord(driver) || (driver.winner !== "a" && driver.winner !== "b")) continue;
        if (typeof driver.key === "string" && typeof driver.summary === "string" && preferences[driver.winner].includes(driver.key)) {
          notes.add(plain(driver.summary));
        }
      }
    }
    if (Array.isArray(insights.warnings)) {
      for (const entry of insights.warnings) {
        if (typeof entry === "string") notes.add(`warnings: ${plain(entry)}`);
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
      compareDecisionHints({ rows, warnings, samples: args.samples }),
      { verify: flagged.size
        ? "Use the measurements in Comparison notes to check the next run."
        : "Use `idk experiment` to test the effect of an individual parameter." },
    ),
  );
  return `${lines.join("\n")}\n`;
}

import type { SkuCatalogReport } from "@idlekit/core";
import type { LtvRow } from "../commands/ltv";

function cell(value: unknown): string {
  if (value === null || value === undefined) return "n/a";
  if (typeof value === "number" && !Number.isFinite(value)) return "n/a";
  return String(value).replaceAll("|", "\\|").replace(/[\r\n]+/g, " ");
}

/** Number of significant digits for revenue columns, which come from floating-point estimates. */
function money(value: number): string {
  return Number.isFinite(value) ? String(Number(value.toPrecision(6))) : "n/a";
}

/** One flat row per horizon for `--format csv`. The action mix stays a JSON object in its own column. */
export function ltvCsvRows(rows: readonly LtvRow[]): Record<string, unknown>[] {
  return rows.map((row) => ({
    horizon: row.horizon,
    seconds: row.seconds,
    segmentSec: row.segmentSec,
    endMoney: row.endMoney,
    endNetWorth: row.endNetWorth,
    deltaNetWorth: row.deltaNetWorth,
    netWorthPerHour: row.netWorthPerHour,
    deltaPerDay: row.deltaPerDay,
    economyValueProxy: row.economyValueProxy,
    grossRevenuePerUser: row.monetization.cumulativeGrossRevenuePerUser,
    netRevenuePerUser: row.monetization.cumulativeNetRevenuePerUser,
    ltvPerUserNetOfCpi: row.monetization.cumulativeLtvPerUser,
    ...(row.sku ? { skuPayerArppu: row.sku.blendedPayerArppu, skuCurrency: row.sku.currency } : {}),
    timeToFirstUpgradeSec: row.guardrails.timeToFirstUpgradeSec,
    stallRatio: row.guardrails.stallRatio,
    droppedRate: row.guardrails.droppedRate,
    growthLog10PerDay: row.guardrails.growthLog10PerDay,
    actionMix: JSON.stringify(row.guardrails.actionMix),
  }));
}

/** Markdown report for `idk ltv --format md`. */
export function renderLtvMarkdown(args: Readonly<{
  scenario: string;
  unitCode: string;
  run: Readonly<{ id: string; seed: number }>;
  horizons: readonly LtvRow[];
  assumptionsWarning: string | null;
  cpi: number;
  insight: string;
  skuCatalog?: SkuCatalogReport;
}>): string {
  const lines = [
    "# LTV Report",
    "",
    `- Scenario: ${args.scenario}`,
    `- Run ID: ${args.run.id}`,
    `- Seed: ${args.run.seed}`,
    `- ${args.insight}`,
    "",
    "## Horizons",
    "",
    `LTV/user is net revenue per user minus the acquisition CPI (${cell(args.cpi)}). Revenue uses the scenario's monetization and retention assumptions in model currency; end net worth is an in-game value in ${args.unitCode}.`,
    "",
    `| Horizon | End net worth (${cell(args.unitCode)}) | Net worth/hour | Gross revenue/user | Net revenue/user | LTV/user, net of CPI | First upgrade (s) | Stall ratio |`,
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...args.horizons.map((row) => [
      "",
      cell(row.horizon),
      cell(row.endNetWorth),
      cell(row.netWorthPerHour),
      money(row.monetization.cumulativeGrossRevenuePerUser),
      money(row.monetization.cumulativeNetRevenuePerUser),
      money(row.monetization.cumulativeLtvPerUser),
      cell(row.guardrails.timeToFirstUpgradeSec),
      cell(Number(row.guardrails.stallRatio.toPrecision(4))),
      "",
    ].join(" | ").trim()),
  ];
  if (args.skuCatalog) {
    const cat = args.skuCatalog;
    lines.push(
      "",
      `## SKU Catalog (Bottom-up LTV, ${cell(cat.horizonDays)}d, ${cell(cat.currency)})`,
      "",
      `- Blended payer ARPPU: ${money(cat.blendedPayerArppu)} ${cell(cat.currency)}`,
      "",
      "SKU revenue per paying user is separate from LTV per user. The LTV estimates above use scenario assumptions.",
      "",
      "| Horizon | SKU revenue per payer | Currency |",
      "| --- | --- | --- |",
      ...args.horizons.map((row) =>
        `| ${cell(row.horizon)} | ${money(row.sku?.blendedPayerArppu ?? cat.blendedPayerArppu)} | ${cell(cat.currency)} |`,
      ),
      "",
      "| Segment | Share of payers | Cumulative spend | ARPPU |",
      "| --- | --- | --- | --- |",
      ...cat.segments.map((seg) =>
        ["", cell(seg.label ?? seg.id), money(seg.shareOfPayers), money(seg.cumulativeSpend), money(seg.arppu), ""]
          .join(" | ")
          .trim(),
      ),
    );
    if (cat.gachaExpected.length > 0) {
      lines.push(
        "",
        "### Gacha Expected Cost (Exact Pity DP)",
        "",
        "| Banner | Expected pulls (1 copy) | Breakthrough copies | Expected total cost | Worst-case total cost |",
        "| --- | --- | --- | --- | --- |",
        ...cat.gachaExpected.map((g) =>
          [
            "",
            cell(g.label ?? g.id),
            money(g.expectedPullsSingle),
            cell(g.breakthroughCopies),
            money(g.expectedCostTotal),
            money(g.worstCaseCostTotal),
            "",
          ]
            .join(" | ")
            .trim(),
        ),
      );
    }
  }
  if (args.assumptionsWarning) lines.push("", "## Assumptions", "", `- ${args.assumptionsWarning}`);
  lines.push("", "Run with `--format json` for the full horizon rows, monetization config, and quantiles.");
  return `${lines.join("\n")}\n`;
}

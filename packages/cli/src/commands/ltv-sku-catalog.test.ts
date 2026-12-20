import { describe, expect, it } from "bun:test";
import { mkdtemp, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { selfCliCommand } from "../runtime/selfCli";

const CLI_ENTRY = resolve(import.meta.dir, "../main.ts");
const SCENARIO = resolve(import.meta.dir, "../../../../examples/tutorials/01-cafe-baseline.json");

function runIdk(args: readonly string[]) {
  const proc = Bun.spawnSync(selfCliCommand(args, CLI_ENTRY), {
    cwd: resolve(import.meta.dir, "../../../.."),
    stdout: "pipe",
    stderr: "pipe",
    env: process.env,
  });
  return {
    exitCode: proc.exitCode,
    stdout: proc.stdout.toString(),
    stderr: proc.stderr.toString(),
  };
}

describe("idk ltv --sku-catalog", () => {
  it("attaches verified bottom-up skuCatalog report to JSON and Markdown outputs when provided, and omits it otherwise", async () => {
    const dir = await mkdtemp(join(tmpdir(), "idlekit-sku-ltv-"));
    try {
      const catalogPath = join(dir, "sku-catalog.json");
      await writeFile(
        catalogPath,
        JSON.stringify({
          schemaVersion: 1,
          currency: "KRW",
          skus: [
            { id: "monthly_pass", kind: "subscription", price: 9900, cooldownDays: 30 },
            { id: "starter_pack", kind: "pack", price: 4900, capPerPeriod: { maxPurchases: 1 } },
          ],
          segments: [
            {
              id: "dolphin",
              shareOfPayers: 0.6,
              purchases: [
                { skuId: "monthly_pass", cadenceDays: 30 },
                { skuId: "starter_pack", count: 1 },
              ],
            },
            {
              id: "whale",
              shareOfPayers: 0.4,
              purchases: [
                { skuId: "monthly_pass", cadenceDays: 30 },
                { skuId: "starter_pack", count: 5 },
              ],
            },
          ],
          gacha: [
            {
              id: "core_banner",
              baseRate: 0.02,
              softPityStart: 50,
              hardPity: 70,
              costPerPull: 2500,
              breakthroughCopies: 2,
            },
          ],
        }),
      );

      const withoutFlag = runIdk(["ltv", SCENARIO, "--horizons", "7d,30d", "--step", "3600", "--format", "json"]);
      expect(withoutFlag.exitCode).toBe(0);
      const plainJson = JSON.parse(withoutFlag.stdout);
      expect(plainJson.skuCatalog).toBeUndefined();

      const withFlagJson = runIdk([
        "ltv",
        SCENARIO,
        "--horizons",
        "7d,30d",
        "--step",
        "3600",
        "--sku-catalog",
        catalogPath,
        "--format",
        "json",
      ]);
      expect(withFlagJson.exitCode).toBe(0);
      const enriched = JSON.parse(withFlagJson.stdout);
      expect(enriched.skuCatalog).toBeDefined();
      expect(enriched.skuCatalog.currency).toBe("KRW");
      expect(enriched.skuCatalog.horizonDays).toBe(30);
      // Both segments buy 1 monthly_pass (9900) + 1 starter_pack (4900, capped at 1) = 14800
      expect(enriched.skuCatalog.blendedPayerArppu).toBeCloseTo(14800, 6);
      expect(enriched.skuCatalog.gachaExpected).toHaveLength(1);
      expect(enriched.skuCatalog.gachaExpected[0].expectedPullsSingle).toBeGreaterThan(1);

      const withFlagMd = runIdk([
        "ltv",
        SCENARIO,
        "--horizons",
        "7d,30d",
        "--step",
        "3600",
        "--sku-catalog",
        catalogPath,
        "--format",
        "md",
      ]);
      expect(withFlagMd.exitCode).toBe(0);
      expect(withFlagMd.stdout).toContain("## SKU Catalog (Bottom-up LTV, 30d, KRW)");
      expect(withFlagMd.stdout).toContain("Blended payer ARPPU");
      expect(withFlagMd.stdout).toContain("core_banner");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

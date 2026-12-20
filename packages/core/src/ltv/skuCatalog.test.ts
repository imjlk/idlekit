import { describe, expect, it } from "bun:test";
import { evaluateGachaPity, evaluateSkuCatalog, type SkuCatalogV1Input } from "./skuCatalog";

describe("SKU catalog bottom-up LTV", () => {
  const starfallCatalog: SkuCatalogV1Input = {
    schemaVersion: 1,
    currency: "KRW",
    skus: [
      { id: "monthly_pass", kind: "subscription", price: 9900, cooldownDays: 30 },
      { id: "battle_pass", kind: "pass", price: 19000, cooldownDays: 30 },
      { id: "sector_pack_s", kind: "pack", price: 4900, availableFromDay: 1, capPerPeriod: { maxPurchases: 4 } },
      { id: "sector_pack_l", kind: "pack", price: 119000, availableFromDay: 7, capPerPeriod: { maxPurchases: 2, periodDays: 30 } },
      { id: "mythic_pity", kind: "gacha_bundle", price: 33000, cooldownDays: 7 },
    ],
    segments: [
      {
        id: "dolphin",
        shareOfPayers: 0.7,
        purchases: [
          { skuId: "monthly_pass", cadenceDays: 30 },
          { skuId: "battle_pass", cadenceDays: 30 },
          { skuId: "sector_pack_s", count: 10 }, // lifetime cap 4 clamps this to 4
        ],
      },
      {
        id: "whale",
        shareOfPayers: 0.3,
        purchases: [
          { skuId: "monthly_pass", cadenceDays: 30 },
          { skuId: "battle_pass", cadenceDays: 30 },
          { skuId: "sector_pack_l", count: 10 }, // availableFromDay 7 -> active 83d -> ceil(83/30)=3 periods * 2 = 6
          { skuId: "mythic_pity", count: 12 }, // cooldown 7 -> ceil(90/7)=13 >= 12 -> 12
        ],
      },
    ],
    gacha: [
      {
        id: "mythic_turret",
        baseRate: 0.01,
        softPityStart: 60,
        softPityStep: 0.05,
        hardPity: 80,
        costPerPull: 3000,
        breakthroughCopies: 6,
      },
    ],
  };

  it("computes per-segment spend, caps, cooldowns, availableFromDay, blended ARPPU, and SKU mix", () => {
    const d90 = evaluateSkuCatalog(starfallCatalog, 90);
    expect(d90.currency).toBe("KRW");
    expect(d90.horizonDays).toBe(90);

    const dolphin = d90.segments.find((s) => s.id === "dolphin")!;
    // 3*9900 + 3*19000 + 4*4900 = 29700 + 57000 + 19600 = 106300
    expect(dolphin.cumulativeSpend).toBe(106300);
    expect(dolphin.arppu).toBe(106300);
    expect(dolphin.lines.find((l) => l.skuId === "sector_pack_s")?.purchases).toBe(4);

    const whale = d90.segments.find((s) => s.id === "whale")!;
    // 3*9900 + 3*19000 + 6*119000 + 12*33000 = 29700 + 57000 + 714000 + 396000 = 1196700
    expect(whale.cumulativeSpend).toBe(1196700);
    expect(whale.lines.find((l) => l.skuId === "sector_pack_l")?.purchases).toBe(6);

    const expectedBlended = 0.7 * 106300 + 0.3 * 1196700;
    expect(d90.blendedPayerArppu).toBeCloseTo(expectedBlended, 6);

    const shareSum = d90.skuMix.bySku.reduce((acc, row) => acc + row.revenueShare, 0);
    expect(shareSum).toBeCloseTo(1, 9);
    const kindShareSum = d90.skuMix.byKind.reduce((acc, row) => acc + row.revenueShare, 0);
    expect(kindShareSum).toBeCloseTo(1, 9);

    // At day 1, sector_pack_s (availableFromDay: 1) and sector_pack_l (availableFromDay: 7) yield 0 purchases.
    const d1 = evaluateSkuCatalog(starfallCatalog, 1);
    expect(d1.segments.find((s) => s.id === "dolphin")?.lines.find((l) => l.skuId === "sector_pack_s")?.purchases).toBe(0);
    expect(d1.segments.find((s) => s.id === "whale")?.lines.find((l) => l.skuId === "sector_pack_l")?.purchases).toBe(0);
  });

  it("computes exact Markov/DP expected pulls and costs for gacha pity banners", () => {
    // Pure geometric truncated at hardPity = 10 with no soft pity ramp (softPityStart = 10, baseRate = 0.1).
    // Exact E[X] = sum_{k=0}^{9} (0.9)^k = (1 - 0.9^10) / 0.1 = 6.513215599
    const pureHard = evaluateGachaPity({
      id: "hard-only",
      baseRate: 0.1,
      softPityStart: 10,
      hardPity: 10,
      costPerPull: 100,
      breakthroughCopies: 3,
    });
    const closedForm = (1 - Math.pow(0.9, 10)) / 0.1;
    expect(pureHard.expectedPullsSingle).toBeCloseTo(closedForm, 9);
    expect(pureHard.expectedPullsTotal).toBeCloseTo(closedForm * 3, 9);
    expect(pureHard.expectedCostTotal).toBeCloseTo(closedForm * 3 * 100, 6);
    expect(pureHard.worstCaseCostTotal).toBe(3000);

    // With soft pity, expected pulls must be strictly below pure hard pity and <= hardPity.
    const withSoft = evaluateGachaPity({
      id: "with-soft",
      baseRate: 0.01,
      softPityStart: 60,
      softPityStep: 0.05,
      hardPity: 80,
      costPerPull: 3000,
      breakthroughCopies: 6,
    });
    const noSoft = evaluateGachaPity({
      id: "no-soft",
      baseRate: 0.01,
      softPityStart: 80,
      hardPity: 80,
      costPerPull: 3000,
      breakthroughCopies: 6,
    });
    expect(withSoft.expectedPullsSingle).toBeLessThan(noSoft.expectedPullsSingle);
    expect(withSoft.expectedPullsSingle).toBeGreaterThan(1);
    expect(withSoft.expectedPullsSingle).toBeLessThanOrEqual(80);
    expect(withSoft.effectiveRate).toBeCloseTo(1 / withSoft.expectedPullsSingle, 12);
  });

  it("rejects unknown SKU references and segment shares that do not sum to 1", () => {
    expect(() =>
      evaluateSkuCatalog(
        {
          skus: [{ id: "a", kind: "pack", price: 10 }],
          segments: [{ id: "s1", shareOfPayers: 0.5, purchases: [{ skuId: "a", count: 1 }] }],
        },
        30,
      ),
    ).toThrow("shareOfPayers must sum to 1");

    expect(() =>
      evaluateSkuCatalog(
        {
          skus: [{ id: "a", kind: "pack", price: 10 }],
          segments: [{ id: "s1", shareOfPayers: 1, purchases: [{ skuId: "missing", count: 1 }] }],
        },
        30,
      ),
    ).toThrow("unknown skuId");
  });
});

describe("SKU schedule boundaries", () => {
  function project(days: number, cooldownDays: number, cadenceDays?: number) {
    return evaluateSkuCatalog({
      skus: [{ id: "pass", price: 10, cooldownDays, capPerPeriod: { maxPurchases: 2, periodDays: 30 } }],
      segments: [{ id: "all", shareOfPayers: 1, purchases: [{ skuId: "pass", count: 10, cadenceDays }] }],
    }, days).blendedPayerArppu;
  }

  it("applies both constraints to the last, incomplete period", () => {
    expect(project(30, 12)).toBe(20);
    expect(project(37, 12)).toBe(30);
    expect(project(42, 12)).toBe(30);
    expect(project(43, 12)).toBe(40);
    expect(project(37, 1, 12)).toBe(30);
    expect(project(37, 20)).toBe(20);
    expect(project(0.3, 0.1)).toBe(20);
  });

  it("keeps fractional period ends exclusive without erasing tiny purchase intervals", () => {
    const catalog = {
      skus: [{ id: "sku", price: 1, cooldownDays: 0.1, capPerPeriod: { periodDays: 0.3, maxPurchases: 2 } }],
      segments: [{ id: "payer", shareOfPayers: 1, purchases: [{ skuId: "sku", count: 100 }] }],
    };
    expect(evaluateSkuCatalog(catalog, 3.7).blendedPayerArppu).toBe(25);
    expect(evaluateSkuCatalog(catalog, 3.700000000000001).blendedPayerArppu).toBe(26);
    expect(evaluateSkuCatalog(catalog, 1e-8).blendedPayerArppu).toBe(1);
  });

  it("cannot bypass a lifetime cap by repeating the rule in a segment", () => {
    const rule = { skuId: "pass", count: 1 };
    expect(() => evaluateSkuCatalog({
      skus: [{ id: "pass", price: 10, capPerPeriod: { maxPurchases: 1 } }],
      segments: [{ id: "all", shareOfPayers: 1, purchases: [rule, rule] }],
    }, 37)).toThrow("duplicate purchase rule");
  });

  it("limits worst-case cost to the first guaranteed pull, including a guaranteed first pull", () => {
    const banner = { id: "early", baseRate: 0.5, softPityStart: 2, softPityStep: 0.5, hardPity: 10, costPerPull: 10, breakthroughCopies: 1 };
    const early = evaluateGachaPity(banner);
    expect(early.expectedCostTotal).toBe(15);
    expect(early.worstCaseCostTotal).toBe(20);
    expect(evaluateGachaPity({ ...banner, baseRate: 1, breakthroughCopies: 3 }).worstCaseCostTotal).toBe(30);
  });
});

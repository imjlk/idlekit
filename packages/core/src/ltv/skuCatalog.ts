import { z } from "zod";

export const SKU_KINDS = ["subscription", "pass", "pack", "gacha_bundle", "cosmetic", "other"] as const;
export type SkuKind = (typeof SKU_KINDS)[number];

export const skuCapPerPeriodSchema = z.object({
  maxPurchases: z.number().int().positive(),
  /** Period length in days. Omitted means a lifetime cap over the entire horizon. */
  periodDays: z.number().finite().positive().optional(),
});

export type SkuCapPerPeriod = z.output<typeof skuCapPerPeriodSchema>;

export const skuItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).optional(),
  kind: z.enum(SKU_KINDS).default("pack"),
  price: z.number().finite().nonnegative(),
  availableFromDay: z.number().finite().nonnegative().default(0),
  cooldownDays: z.number().finite().positive().optional(),
  capPerPeriod: skuCapPerPeriodSchema.optional(),
});

export type SkuItem = z.output<typeof skuItemSchema>;
export type SkuItemInput = z.input<typeof skuItemSchema>;

export const segmentPurchaseRuleSchema = z
  .object({
    skuId: z.string().min(1),
    /** Target purchase count over the horizon (acts as an upper bound when combined with cadenceDays). */
    count: z.number().int().nonnegative().optional(),
    /** Purchase cadence in days (e.g. 30 for a monthly pass -> ceil(activeDays / cadenceDays)). */
    cadenceDays: z.number().finite().positive().optional(),
    /** Optional day when this segment starts buying the SKU (clamped to >= sku.availableFromDay). */
    startsAtDay: z.number().finite().nonnegative().optional(),
  })
  .refine(
    (rule) => rule.count !== undefined || rule.cadenceDays !== undefined,
    "each segment purchase rule must specify count or cadenceDays",
  );

export type SegmentPurchaseRule = z.output<typeof segmentPurchaseRuleSchema>;

export const skuSegmentSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1).optional(),
  shareOfPayers: z.number().finite().nonnegative(),
  purchases: z.array(segmentPurchaseRuleSchema),
});

export type SkuSegment = z.output<typeof skuSegmentSchema>;

export const gachaBannerSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1).optional(),
    baseRate: z.number().finite().gt(0).lte(1),
    /** 1-based pull index where soft pity ramp begins. */
    softPityStart: z.number().int().positive(),
    /** Per-pull probability added starting at softPityStart. Defaults to linear ramp to 1 at hardPity. */
    softPityStep: z.number().finite().nonnegative().optional(),
    /** 1-based pull index guaranteed to hit (probability = 1). */
    hardPity: z.number().int().positive(),
    costPerPull: z.number().finite().nonnegative(),
    /** Total copies required for target breakthrough (i.i.d. pity resets per copy). */
    breakthroughCopies: z.number().int().positive().default(1),
  })
  .superRefine((banner, ctx) => {
    if (banner.softPityStart > banner.hardPity) {
      ctx.addIssue({
        code: "custom",
        path: ["softPityStart"],
        message: `softPityStart (${banner.softPityStart}) must be <= hardPity (${banner.hardPity})`,
      });
    }
  });

export type GachaBanner = z.output<typeof gachaBannerSchema>;
export type GachaBannerInput = z.input<typeof gachaBannerSchema>;

export const skuCatalogV1Schema = z
  .object({
    schemaVersion: z.literal(1).default(1),
    currency: z.string().min(1).default("USD"),
    skus: z.array(skuItemSchema).min(1),
    segments: z.array(skuSegmentSchema).min(1),
    gacha: z.array(gachaBannerSchema).optional(),
  })
  .superRefine((catalog, ctx) => {
    const skuIds = new Set<string>();
    for (let i = 0; i < catalog.skus.length; i += 1) {
      const id = catalog.skus[i]!.id;
      if (skuIds.has(id)) {
        ctx.addIssue({ code: "custom", path: ["skus", i, "id"], message: `duplicate sku id: ${id}` });
      }
      skuIds.add(id);
    }

    const segIds = new Set<string>();
    let shareSum = 0;
    for (let i = 0; i < catalog.segments.length; i += 1) {
      const seg = catalog.segments[i]!;
      if (segIds.has(seg.id)) {
        ctx.addIssue({ code: "custom", path: ["segments", i, "id"], message: `duplicate segment id: ${seg.id}` });
      }
      segIds.add(seg.id);
      shareSum += seg.shareOfPayers;

      const purchased = new Set<string>();
      for (let j = 0; j < seg.purchases.length; j += 1) {
        const skuId = seg.purchases[j]!.skuId;
        if (purchased.has(skuId)) {
          ctx.addIssue({
            code: "custom",
            path: ["segments", i, "purchases", j, "skuId"],
            message: `duplicate purchase rule for SKU ${skuId} in segment ${seg.id}`,
          });
        }
        purchased.add(skuId);
        if (!skuIds.has(skuId)) {
          ctx.addIssue({
            code: "custom",
            path: ["segments", i, "purchases", j, "skuId"],
            message: `unknown skuId referenced by segment ${seg.id}: ${skuId}`,
          });
        }
      }
    }

    if (!(shareSum > 0) || Math.abs(shareSum - 1) > 1e-6) {
      ctx.addIssue({
        code: "custom",
        path: ["segments"],
        message: `segments shareOfPayers must sum to 1 (received ${shareSum})`,
      });
    }

    if (catalog.gacha) {
      const gachaIds = new Set<string>();
      for (let i = 0; i < catalog.gacha.length; i += 1) {
        const id = catalog.gacha[i]!.id;
        if (gachaIds.has(id)) {
          ctx.addIssue({ code: "custom", path: ["gacha", i, "id"], message: `duplicate gacha id: ${id}` });
        }
        gachaIds.add(id);
      }
    }
  });

export type SkuCatalogV1 = z.output<typeof skuCatalogV1Schema>;
export type SkuCatalogV1Input = z.input<typeof skuCatalogV1Schema>;

export type SkuSegmentLineReport = Readonly<{
  skuId: string;
  kind: SkuKind;
  unitPrice: number;
  purchases: number;
  spend: number;
}>;

export type SkuSegmentReport = Readonly<{
  id: string;
  label?: string;
  shareOfPayers: number;
  cumulativeSpend: number;
  arppu: number;
  lines: readonly SkuSegmentLineReport[];
}>;

export type SkuMixBySkuRow = Readonly<{
  skuId: string;
  kind: SkuKind;
  weightedArppu: number;
  revenueShare: number;
}>;

export type SkuMixByKindRow = Readonly<{
  kind: SkuKind;
  weightedArppu: number;
  revenueShare: number;
}>;

export type GachaExpectedReport = Readonly<{
  id: string;
  label?: string;
  baseRate: number;
  softPityStart: number;
  softPityStep: number;
  hardPity: number;
  costPerPull: number;
  breakthroughCopies: number;
  expectedPullsSingle: number;
  stdDevPullsSingle: number;
  effectiveRate: number;
  expectedPullsTotal: number;
  expectedCostSingle: number;
  expectedCostTotal: number;
  worstCaseCostTotal: number;
}>;

export type SkuCatalogHorizonReport = Readonly<{
  currency: string;
  horizonDays: number;
  blendedPayerArppu: number;
  segments: readonly SkuSegmentReport[];
  skuMix: Readonly<{
    bySku: readonly SkuMixBySkuRow[];
    byKind: readonly SkuMixByKindRow[];
  }>;
}>;

export type SkuCatalogReport = SkuCatalogHorizonReport &
  Readonly<{
    gachaExpected: readonly GachaExpectedReport[];
  }>;

export function parseSkuCatalogV1(raw: unknown): SkuCatalogV1 {
  return skuCatalogV1Schema.parse(raw);
}

/**
 * Exact Markov/DP evaluator for a gacha banner with soft pity ramp and hard pity guarantee.
 * Deterministic with zero RNG noise. Pity resets independently on each hit across `breakthroughCopies`.
 */
export function evaluateGachaPity(rawBanner: GachaBannerInput): GachaExpectedReport {
  const banner = gachaBannerSchema.parse(rawBanner);
  const rampLength = banner.hardPity - banner.softPityStart;
  const step =
    banner.softPityStep ?? (rampLength > 0 ? (1 - banner.baseRate) / (rampLength + 1) : 0);

  let guaranteedPull = banner.hardPity;
  let survival = 1;
  let expectedPullsSingle = 0;
  let expectedPullsSqSingle = 0;

  for (let k = 1; k <= banner.hardPity; k += 1) {
    const p =
      k === banner.hardPity
        ? 1
        : k >= banner.softPityStart
          ? Math.min(1, banner.baseRate + (k - banner.softPityStart + 1) * step)
          : banner.baseRate;
    const hitProb = survival * p;
    expectedPullsSingle += k * hitProb;
    expectedPullsSqSingle += k * k * hitProb;
    if (p === 1) {
      guaranteedPull = k;
      break;
    }
    survival *= 1 - p;
  }

  const variance = Math.max(0, expectedPullsSqSingle - expectedPullsSingle * expectedPullsSingle);
  const stdDevPullsSingle = Math.sqrt(variance);
  const expectedPullsTotal = expectedPullsSingle * banner.breakthroughCopies;
  const expectedCostSingle = expectedPullsSingle * banner.costPerPull;
  const expectedCostTotal = expectedPullsTotal * banner.costPerPull;
  const worstCaseCostTotal = guaranteedPull * banner.breakthroughCopies * banner.costPerPull;

  return {
    id: banner.id,
    ...(banner.label ? { label: banner.label } : {}),
    baseRate: banner.baseRate,
    softPityStart: banner.softPityStart,
    softPityStep: step,
    hardPity: banner.hardPity,
    costPerPull: banner.costPerPull,
    breakthroughCopies: banner.breakthroughCopies,
    expectedPullsSingle,
    stdDevPullsSingle,
    effectiveRate: 1 / expectedPullsSingle,
    expectedPullsTotal,
    expectedCostSingle,
    expectedCostTotal,
    worstCaseCostTotal,
  };
}

// Convert the decimal day values to a common integer unit before subtracting dates.
// A residual such as 3.7 - 12 * 0.3 must not round past an exclusive 0.1-day boundary.
function dayUnits(end: number, start: number, gap: number, period: number) {
  const parts = (value: number) => {
    const [mantissa, exponent] = value.toString().split("e");
    const [whole, fraction = ""] = mantissa!.split(".");
    return { digits: BigInt(whole! + fraction), power: Number(exponent ?? 0) - fraction.length };
  };
  const dates = [parts(end), parts(start), parts(gap), parts(period)] as const;
  const power = Math.min(...dates.map((part) => part.power));
  const ticks = (part: (typeof dates)[number]) => part.digits * 10n ** BigInt(part.power - power);
  return [ticks(dates[0]) - ticks(dates[1]), ticks(dates[2]), ticks(dates[3])] as const;
}

function effectivePurchasesForRule(sku: SkuItem, rule: SegmentPurchaseRule, horizonDays: number): number {
  const effectiveStart = Math.max(sku.availableFromDay, rule.startsAtDay ?? 0);
  if (horizonDays <= effectiveStart) return 0;
  const cap = sku.capPerPeriod;
  const [window, gap, period] = dayUnits(
    horizonDays, effectiveStart, Math.max(rule.cadenceDays ?? 0, sku.cooldownDays ?? 0), cap?.periodDays ?? 0,
  );
  const min = (a: bigint, b: bigint) => a < b ? a : b;
  const slots = (span: bigint) => {
    if (span === 0n) return 0n;
    if (gap === 0n) return BigInt(rule.count!);
    return 1n + (span - 1n) / gap;
  };
  let purchases = slots(window);
  if (rule.count !== undefined) purchases = min(purchases, BigInt(rule.count));
  if (cap) {
    const limit = BigInt(cap.maxPurchases);
    if (period === 0n) {
      purchases = min(purchases, limit);
    } else if (limit * gap < period) {
      // The cap binds, so each period can start after the previous cooldown.
      // Otherwise the normal spacing already respects the cap across boundaries.
      const full = window / period;
      purchases = min(purchases, full * limit + min(limit, slots(window % period)));
    }
  }
  if (purchases > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError(`Unsafe purchase count for SKU ${sku.id}`);
  return Number(purchases);
}

/**
 * Pure bottom-up SKU catalog evaluator over `horizonDays`.
 * Computes per-segment spend/ARPPU, blended payer ARPPU, SKU revenue mix by SKU and kind,
 * and exact gacha expected pulls/costs.
 */
export function evaluateSkuCatalog(rawCatalog: SkuCatalogV1Input, horizonDays: number): SkuCatalogReport {
  if (!Number.isFinite(horizonDays) || !(horizonDays > 0)) {
    throw new RangeError(`horizonDays must be a finite number > 0 (received ${horizonDays})`);
  }
  const catalog = skuCatalogV1Schema.parse(rawCatalog);
  const skuById = new Map<string, SkuItem>();
  for (const sku of catalog.skus) skuById.set(sku.id, sku);

  const weightedBySku = new Map<string, number>();
  const weightedByKind = new Map<SkuKind, number>();
  const segments: SkuSegmentReport[] = [];
  let blendedPayerArppu = 0;

  for (const seg of catalog.segments) {
    const lines: SkuSegmentLineReport[] = [];
    let cumulativeSpend = 0;

    for (const rule of seg.purchases) {
      const sku = skuById.get(rule.skuId)!;
      const purchases = effectivePurchasesForRule(sku, rule, horizonDays);
      const spend = purchases * sku.price;
      cumulativeSpend += spend;
      lines.push({
        skuId: sku.id,
        kind: sku.kind,
        unitPrice: sku.price,
        purchases,
        spend,
      });

      const weighted = seg.shareOfPayers * spend;
      weightedBySku.set(sku.id, (weightedBySku.get(sku.id) ?? 0) + weighted);
      weightedByKind.set(sku.kind, (weightedByKind.get(sku.kind) ?? 0) + weighted);
    }

    blendedPayerArppu += seg.shareOfPayers * cumulativeSpend;
    segments.push({
      id: seg.id,
      ...(seg.label ? { label: seg.label } : {}),
      shareOfPayers: seg.shareOfPayers,
      cumulativeSpend,
      arppu: cumulativeSpend,
      lines,
    });
  }

  const bySku: SkuMixBySkuRow[] = catalog.skus.map((sku) => {
    const weightedArppu = weightedBySku.get(sku.id) ?? 0;
    return {
      skuId: sku.id,
      kind: sku.kind,
      weightedArppu,
      revenueShare: blendedPayerArppu > 0 ? weightedArppu / blendedPayerArppu : 0,
    };
  });

  const byKind: SkuMixByKindRow[] = Array.from(weightedByKind.entries()).map(([kind, weightedArppu]) => ({
    kind,
    weightedArppu,
    revenueShare: blendedPayerArppu > 0 ? weightedArppu / blendedPayerArppu : 0,
  }));

  const gachaExpected = (catalog.gacha ?? []).map((banner) => evaluateGachaPity(banner));

  return {
    currency: catalog.currency,
    horizonDays,
    blendedPayerArppu,
    segments,
    skuMix: { bySku, byKind },
    gachaExpected,
  };
}

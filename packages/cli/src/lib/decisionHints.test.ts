import { describe, expect, it } from "bun:test";
import type { GrowthSegment } from "@idlekit/core";
import { buildCompareKpiRows } from "@idlekit/core";
import {
  PACING_TARGETS,
  compareDecisionHints,
  compareSeedDecisionHints,
  experienceDecisionHints,
  experimentDecisionHints,
  renderDecisionHints,
  minUnanimousSeeds,
  slowWindowSummary,
  type CompareSeedRow,
  type ExperienceHintInput,
} from "./decisionHints";

const QUIET: ExperienceHintInput = {
  perceived: { firstVisibleChangeSec: 5, visibleChangesPerMinute: 4, maxNoRewardGapSec: 30, p95PostPurchaseFeedbackSec: 1, visibleChangeCount: 40, activeSeconds: 600 },
  growth: { segments: [{ tFrom: 0, tTo: 600, regime: "exp", slope: 0.01, doublingTimeSec: 30 }] },
  milestones: { coverage: "complete" },
  session: { budgetStops: 0, lostRewardSec: 0, offlineElapsedSec: 0 },
  endNetWorthLog10: 6,
};

describe("decision hints", () => {
  it("stays quiet when every reading meets the default targets", () => {
    expect(experienceDecisionHints(QUIET)).toEqual({ bottlenecks: [], adjustments: [], risks: [] });
  });

  it("measures pacing against the intent's targets", () => {
    const hints = experienceDecisionHints({
      ...QUIET,
      intent: "frequent-progression",
      perceived: { ...QUIET.perceived, firstVisibleChangeSec: 20, visibleChangesPerMinute: 0.5, maxNoRewardGapSec: 240, p95PostPurchaseFeedbackSec: 6 },
    });
    expect(PACING_TARGETS["frequent-progression"].firstVisibleSec).toBe(5);
    expect(hints.bottlenecks).toEqual([
      "First visible change at 20s is later than the `frequent-progression` target of 5s.",
      "Visible changes per minute is 0.5, below the `frequent-progression` target of 2.",
      "Longest no-reward gap is 240s, above the `frequent-progression` limit of 60s.",
      "P95 post-purchase feedback is 6s, above the `frequent-progression` limit of 3s.",
    ]);
    expect(hints.adjustments[0]).toContain("about 75% (20s → 5s)");
    expect(hints.adjustments[1]).toContain("about 4x");
    expect(hints.adjustments[2]).toContain("about 75%");
  });

  it("reads slow windows with a what-if only when exponential windows are a fair reference", () => {
    const mixed: GrowthSegment[] = [
      { tFrom: 0, tTo: 300, regime: "exp", slope: 0.02 },
      { tFrom: 300, tTo: 900, regime: "softcap", slope: 0.002 },
      { tFrom: 900, tTo: 1000, regime: "stall", slope: 0, doublingTimeSec: 7200 },
    ];
    const summary = slowWindowSummary({ segments: mixed });
    expect(summary.share).toBeCloseTo(0.7, 12);
    expect(summary.longest).toMatchObject({ tFrom: 300, tTo: 900 });
    expect(summary.referenceSlope).toBe(0.02);
    expect(summary.estimatedSec).toBeCloseTo(60, 9);
    const hints = experienceDecisionHints({ ...QUIET, growth: { segments: mixed } });
    expect(hints.bottlenecks[0]).toContain("cover 70% of the sampled growth trace (2 window(s)); growth first slows at 5m; by the end the tracked value doubles every 2h");
    expect(hints.adjustments[0]).toContain("about 60s instead of 10m (90% shorter)");

    const plateau = slowWindowSummary({ segments: [{ tFrom: 0, tTo: 5, regime: "exp", slope: 1 }, { tFrom: 5, tTo: 1000, regime: "softcap", slope: 0.001 }] });
    expect(plateau.referenceSlope).toBeUndefined();
    const plateauHints = experienceDecisionHints({
      ...QUIET,
      growth: { segments: [{ tFrom: 0, tTo: 5, regime: "exp", slope: 1 }, { tFrom: 5, tTo: 1000, regime: "softcap", slope: 0.001 }] },
    });
    expect(plateauHints.adjustments[0]).toStartWith("Growth leaves the exponential regime at 5s.");
  });

  it("collects data-quality risks", () => {
    const hints = experienceDecisionHints({
      ...QUIET,
      milestones: { coverage: "partial" },
      session: { budgetStops: 2, lostRewardSec: 600, offlineElapsedSec: 1000 },
      endNetWorthLog10: Number.POSITIVE_INFINITY,
      monteCarlo: { firstVisible: { accounting: { rightCensored: 3, failed: 0, unsupported: 0 }, population: { status: "outside-observed-range" } } },
      uxFlags: [{ code: "TOO_MANY_DROPS", severity: "warn" }],
      monetizationConfigured: false,
    });
    expect(hints.risks).toHaveLength(8);
    expect(hints.risks[0]).toStartWith("2 active block(s) were cut short");
    expect(hints.risks[2]).toContain("discarded 60% of offline time");
    expect(hints.risks[5]).toBe("Monte Carlo population p95 is outside-observed-range.");
    expect(hints.risks[6]).toContain("`TOO_MANY_DROPS`");
  });

  it("shows the competing KPIs when the sides win on different metrics", () => {
    const rows = buildCompareKpiRows([
      { metric: "endNetWorth", better: "b", measured: { a: { endNetWorth: "100" }, b: { endNetWorth: "120" } } },
      { metric: "visibleChangesPerMinute", better: "b", measured: { a: { visibleChangesPerMinute: 1 }, b: { visibleChangesPerMinute: 2 } } },
      { metric: "maxNoRewardGapSec", better: "a", measured: { a: { maxNoRewardGapSec: 60 }, b: { maxNoRewardGapSec: 90 } } },
      { metric: "custom", measured: {} },
    ]);
    const hints = compareDecisionHints({ rows, warnings: [] });
    expect(hints.bottlenecks).toEqual(["B trails A on `maxNoRewardGapSec` (lower is better): 60 → 90 (+50%)."]);
    expect(hints.adjustments[0]).toContain("A leads on `maxNoRewardGapSec`");
    expect(hints.adjustments[0]).toContain("B leads on `endNetWorth`");
    expect(hints.adjustments[0]).toContain("primary KPI");
    expect(hints.adjustments[0]).not.toMatch(/Keep A|Move toward B/);
    expect(hints.risks).toEqual(["`custom` could not be ranked."]);
  });

  it("reads a zero end net worth as zero, not as an overflow", () => {
    expect(experienceDecisionHints({ ...QUIET, endNetWorthLog10: Number.NEGATIVE_INFINITY }).risks).toEqual([]);
    expect(experienceDecisionHints({ ...QUIET, endNetWorthLog10: Number.NaN }).risks[0]).toContain("finite range");
  });

  it("names the single seeded session behind pacing hints when Monte Carlo ran", () => {
    const monteCarlo = { draws: 8, firstVisible: { accounting: { rightCensored: 0, failed: 0, unsupported: 0 }, population: { status: "observed" } } };
    expect(experienceDecisionHints({ ...QUIET, monteCarlo }).risks).toEqual([
      "Pacing and growth hints read one seeded session; the Monte Carlo summary covers all 8 draws.",
    ]);
  });

  it("qualifies a single-seed A/B lead instead of recommending a side", () => {
    const rows = buildCompareKpiRows([
      { metric: "endNetWorth", better: "b", measured: { a: { endNetWorth: "100" }, b: { endNetWorth: "120" } } },
      { metric: "droppedRate", better: "tie", measured: { a: { droppedRate: 0 }, b: { droppedRate: 0 } } },
    ]);
    const single = compareDecisionHints({ rows, warnings: [] });
    expect(single.adjustments[0]).toContain("B leads on 1 of 2 KPI(s) (`endNetWorth` +20%)");
    expect(single.adjustments[0]).toContain("one seeded run per side");
    expect(single.adjustments[0]).toContain("`--seeds 6`");
    expect(single.adjustments[0]).not.toMatch(/Move toward B\.|Keep A\./);
    const aRows = rows.map((row) => row.better === "b" ? { ...row, better: "a" as const } : row);
    expect(compareDecisionHints({ rows: aRows, warnings: [] }).adjustments[0]).toContain("one seeded run per side");
    const drawn = compareDecisionHints({ rows, warnings: [], samples: 16 });
    expect(drawn.adjustments[0]).toContain("over 16 draws per side");
    expect(drawn.adjustments[0]).not.toContain("--seed");
  });

  it("names a side for seed verdicts only and explains an inconclusive split", () => {
    const row = (metric: string, better: string, wins: CompareSeedRow["wins"], bWinShare: CompareSeedRow["bWinShare"]): CompareSeedRow =>
      ({ metric, better, a: "100", b: "120", wins, bWinShare });
    const won = compareSeedDecisionHints({
      rows: [row("endNetWorth", "b", { a: 0, b: 8, tie: 0 }, { estimate: 1, lower: 0.631, upper: 1 })],
      warnings: [], seeds: 8, confidence: 0.95,
    });
    expect(won.adjustments).toEqual(["B wins on `endNetWorth` over 8 paired seeds at 95% confidence. Move toward B if those KPIs match the design intent."]);
    expect(won.risks).toEqual([]);
    const short = compareSeedDecisionHints({
      rows: [row("endNetWorth", "inconclusive", { a: 0, b: 3, tie: 0 }, { estimate: 1, lower: 0.292, upper: 1 })],
      warnings: [], seeds: 3, confidence: 0.95,
    });
    expect(short.adjustments[0]).toContain("No selected KPI separates A and B over 3 paired seeds");
    expect(short.adjustments[0]).toContain("`--seeds`");
    expect(short.risks).toEqual([
      "`endNetWorth` is inconclusive: B wins 3 of 3 decided seeds, and its win share interval 0.292–1 includes one half.",
      "A unanimous split needs at least 6 decided seeds to clear 95% confidence; `endNetWorth` has 3.",
    ]);
    const split = compareSeedDecisionHints({
      rows: [
        row("endMoney", "a", { a: 9, b: 1, tie: 0 }, { estimate: 0.1, lower: 0.003, upper: 0.445 }),
        row("droppedRate", "tie", { a: 0, b: 0, tie: 10 }, null),
        row("visibleChangesPerMinute", "inconclusive", { a: 4, b: 6, tie: 0 }, { estimate: 0.6, lower: 0.262, upper: 0.878 }),
      ],
      warnings: [], seeds: 10, confidence: 0.95,
    });
    expect(split.bottlenecks).toEqual(["B trails A on `endMoney`: A wins 9 of 10 decided seeds (median 100 → 120)."]);
    expect(split.adjustments[0]).toContain("A wins on `endMoney` over 10 paired seeds");
    // A mixed split long enough to be decided gets no seed-count advice.
    expect(split.risks).toEqual(["`visibleChangesPerMinute` is inconclusive: B wins 6 of 10 decided seeds, and its win share interval 0.262–0.878 includes one half."]);
    const tied = compareSeedDecisionHints({ rows: [row("droppedRate", "tie", { a: 0, b: 0, tie: 4 }, null)], warnings: [], seeds: 4, confidence: 0.95 });
    expect(tied.adjustments[0]).toContain("Every seed ties");
  });

  it("counts the seeds a unanimous split needs", () => {
    expect(minUnanimousSeeds(0.95)).toBe(6);
    expect(minUnanimousSeeds(0.99)).toBe(8);
    expect(minUnanimousSeeds(0.5)).toBe(3);
    expect(() => minUnanimousSeeds(1)).toThrow(RangeError);
  });

  it("names the strongest experiment lever and judges it against the objective", () => {
    const hints = experimentDecisionHints({
      candidates: [
        { id: "baseline", metrics: [{ metricId: "endMoney", status: "observed", value: "100" }], constraintViolations: [] },
        { id: "oat:a:2", metrics: [{ metricId: "endMoney", status: "observed", value: "150" }], constraintViolations: [] },
        { id: "oat:b:2", metrics: [{ metricId: "endMoney", status: "observed", value: "100" }], constraintViolations: ["cap"] },
      ],
      elasticities: [
        { dimensionId: "a", candidateId: "oat:a:2", metricId: "endMoney", status: "observed", elasticity: "0.5", direction: "higher" },
        { dimensionId: "b", candidateId: "oat:b:2", metricId: "endMoney", status: "observed", elasticity: "0", direction: "flat" },
        { dimensionId: "c", candidateId: "oat:c:2", metricId: "endMoney", status: "unavailable", elasticity: null, direction: "unavailable" },
      ],
      pareto: { nonDominated: ["oat:a:2"], uncompared: [] },
      objectives: [{ id: "rich", metricId: "endMoney", sense: "higher" }],
    });
    expect(hints.adjustments[0]).toBe("`endMoney` responds most to `a`: probe `oat:a:2` moved it higher, better for objective `rich` (100 → 150, +50%; local elasticity 0.5).");
    expect(hints.bottlenecks).toEqual([
      "`endMoney` did not move for `b`; those probes are not levers for it at this horizon.",
      "Candidate `oat:b:2` violates `cap`.",
    ]);
    expect(hints.risks[0]).toBe("1 elasticity cell(s) are unavailable (a censored, failed, or zero baseline reading).");
  });

  it("does not recommend a lever from a probe that violates a constraint", () => {
    const candidate = (id: string, value: string, constraintViolations: string[] = []) =>
      ({ id, metrics: [{ metricId: "endMoney", status: "observed", value }], constraintViolations });
    const hints = experimentDecisionHints({
      candidates: [candidate("baseline", "100"), candidate("oat:a:2", "900", ["cap"]), candidate("oat:b:2", "120")],
      elasticities: [
        { dimensionId: "a", candidateId: "oat:a:2", metricId: "endMoney", status: "observed", elasticity: "8", direction: "higher" },
        { dimensionId: "b", candidateId: "oat:b:2", metricId: "endMoney", status: "observed", elasticity: "0.2", direction: "higher" },
      ],
      pareto: { nonDominated: [], uncompared: [] },
    });
    expect(hints.adjustments[0]).toStartWith("`endMoney` responds most to `b`: probe `oat:b:2`");
    expect(hints.bottlenecks).toContain("Candidate `oat:a:2` violates `cap`.");

    const blocked = experimentDecisionHints({
      candidates: [candidate("baseline", "100"), candidate("oat:a:2", "900", ["cap"])],
      elasticities: [
        { dimensionId: "a", candidateId: "oat:a:2", metricId: "endMoney", status: "observed", elasticity: "8", direction: "higher" },
      ],
      pareto: { nonDominated: [], uncompared: [] },
    });
    expect(blocked.adjustments).toEqual([]);
    expect(blocked.bottlenecks).toContain("`endMoney` moved only for probes that violate a constraint (`a`); no lever is recommended for it.");

    // A flat admissible probe is not a lever either, even when it is the only admissible one.
    const flatOnly = experimentDecisionHints({
      candidates: [candidate("baseline", "100"), candidate("oat:a:2", "900", ["cap"]), candidate("oat:b:2", "100")],
      elasticities: [
        { dimensionId: "a", candidateId: "oat:a:2", metricId: "endMoney", status: "observed", elasticity: "8", direction: "higher" },
        { dimensionId: "b", candidateId: "oat:b:2", metricId: "endMoney", status: "observed", elasticity: "0", direction: "flat" },
      ],
      pareto: { nonDominated: [], uncompared: [] },
    });
    expect(flatOnly.adjustments).toEqual([]);
    expect(flatOnly.bottlenecks).toEqual([
      "`endMoney` moved only for probes that violate a constraint (`a`); no lever is recommended for it.",
      "`endMoney` did not move for `b`; those probes are not levers for it at this horizon.",
      "Candidate `oat:a:2` violates `cap`.",
    ]);
  });

  it("renders a stable section with placeholders", () => {
    const md = renderDecisionHints({ bottlenecks: [], adjustments: ["x"], risks: [] }, { verify: "Verify it." }).join("\n");
    expect(md).toBe([
      "## Decision hints",
      "",
      "### Bottlenecks",
      "",
      "- None crossed the thresholds in this run.",
      "",
      "### Recommended adjustment direction",
      "",
      "- x",
      "",
      "### Risk summary",
      "",
      "- No data-quality risk detected.",
      "",
      "_Hints are heuristics computed from this report's measurements. Verify it._",
    ].join("\n"));
  });
});

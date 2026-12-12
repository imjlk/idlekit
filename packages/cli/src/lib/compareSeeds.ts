import { logicalDrawSeed, seedComparisonVerdict, type SeedOutcome } from "@idlekit/core";
import type { CompareWarning } from "./decisionHints";

/** `compare --seeds` limits and the fixed confidence of its verdict. */
export const MAX_COMPARE_SEEDS = 1000;
export const COMPARE_SEED_CONFIDENCE = 0.95;
export const COMPARE_SEED_METHOD = "paired-seeds-exact-binomial" as const;

/** Metrics a compare insight driver may name (the output schema's driver key enum). */
const DRIVER_KEYS = new Set([
  "endNetWorth",
  "droppedRate",
  "etaToTargetWorth",
  "timeToMilestone",
  "visibleChangesPerMinute",
  "maxNoRewardGapSec",
]);

/**
 * Take the first `count` distinct logical draw seeds in order. Skipping a repeated 32-bit seed keeps the
 * sample size honest and preserves the prefix when the requested count grows.
 */
export function compareTrialSeeds(baseSeed: number, count: number): number[] {
  if (!Number.isInteger(count) || count < 2 || count > MAX_COMPARE_SEEDS) {
    throw new RangeError(`compare needs 2 to ${MAX_COMPARE_SEEDS} paired seeds`);
  }
  const seeds = new Set<number>();
  for (let index = 0; seeds.size < count; index++) {
    seeds.add(logicalDrawSeed(baseSeed, index));
  }
  return [...seeds];
}

export type SeedWarning = CompareWarning & Readonly<{ seeds: readonly number[] }>;

/**
 * Comparison warnings of every trial, one entry per code and metric set. The message is the first trial's, and
 * `seeds` lists every trial seed that raised it.
 */
export function mergeSeedWarnings(trials: readonly Readonly<{ seed: number; warnings: readonly CompareWarning[] }>[]): SeedWarning[] {
  const merged = new Map<string, { code: string; metrics: string[]; message: string; seeds: number[] }>();
  for (const trial of trials) {
    for (const warning of trial.warnings) {
      const key = `${warning.code}\u0000${JSON.stringify([...warning.metrics].sort())}`;
      const entry = merged.get(key);
      if (entry) {
        if (!entry.seeds.includes(trial.seed)) entry.seeds.push(trial.seed);
      } else {
        merged.set(key, { code: warning.code, metrics: [...warning.metrics], message: warning.message, seeds: [trial.seed] });
      }
    }
  }
  return [...merged.values()];
}

type Side = "a" | "b";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A trial's measured value of `metric` on one side, as the single-seed output prints it. */
function measuredValue(result: Readonly<Record<string, unknown>>, side: Side, metric: string): unknown {
  const measured = isRecord(result.measured) ? result.measured[side] : undefined;
  return isRecord(measured) ? measured[metric] : undefined;
}

/** The side a trial preferred, including one whose ranking a comparison warning withheld. */
function trialOutcome(result: Readonly<Record<string, unknown>>): SeedOutcome {
  const better = result.better === "undetermined" && isRecord(result.detail) ? result.detail.measuredBetter : result.better;
  if (better === "a" || better === "b" || better === "tie") return better;
  throw new RangeError(`compare trial for ${String(result.metric)} has no measured decision`);
}

/** Keep enough digits to distinguish bounds near the decision threshold and near unanimity. */
export function formatWinShare(value: number): string {
  if (!Number.isFinite(value)) return "n/a";
  for (let digits = 3; digits <= 17; digits++) {
    const rounded = Number(value.toPrecision(digits));
    if (rounded === value || (rounded !== 0.5 && rounded !== 1)) return String(rounded);
  }
  return String(value);
}

/**
 * One metric over paired seeds.
 *
 * `trials` are single-seed results of the same metric, one per trial seed. `order` sorts trial indexes by one side's
 * measured value in that metric's own order (engine order for amounts, the comparable ETA for reach times). The
 * median is the lower middle trial, so it is always a measured value. A metric that any trial flagged is withheld:
 * `better` is `undetermined` and `detail.measuredBetter` keeps the seed verdict.
 */
export function aggregateSeedMetric(args: Readonly<{
  metric: string;
  baseSeed: number;
  withheld: boolean;
  trials: readonly Readonly<{ seed: number; result: Readonly<Record<string, unknown>> }>[];
  order: Readonly<Record<Side, (left: number, right: number) => number>>;
}>): Record<string, unknown> {
  const { metric, trials } = args;
  if (trials.length === 0) throw new RangeError("aggregateSeedMetric needs at least one trial");
  const verdict = seedComparisonVerdict(trials.map((trial) => trialOutcome(trial.result)), COMPARE_SEED_CONFIDENCE);
  const value = (index: number, side: Side) => measuredValue(trials[index]!.result, side, metric);
  const spread = (side: Side) => {
    const sorted = trials.map((_, index) => index).sort((left, right) => args.order[side](left, right) || left - right);
    return {
      median: value(sorted[Math.floor((sorted.length - 1) / 2)]!, side),
      min: value(sorted[0]!, side),
      max: value(sorted[sorted.length - 1]!, side),
    };
  };
  const a = spread("a");
  const b = spread("b");
  const decided = verdict.wins.a + verdict.wins.b;
  const better = args.withheld ? "undetermined" : verdict.better;
  const winner = better === "a" || better === "b" ? better : undefined;
  const interval = verdict.bWinShare ? ` (B win share ${formatWinShare(verdict.bWinShare.lower)}–${formatWinShare(verdict.bWinShare.upper)} at 95%)` : "";
  const label = args.withheld
    ? "undetermined (measured under mismatched conditions; see `_meta.comparisonWarnings`)"
    : verdict.better === "a" || verdict.better === "b" ? verdict.better.toUpperCase() : verdict.better === "tie" ? "none" : "inconclusive";
  return {
    metric,
    better,
    detail: {
      metric,
      source: "measured-seeds",
      method: COMPARE_SEED_METHOD,
      confidence: COMPARE_SEED_CONFIDENCE,
      ...(args.withheld ? { measuredBetter: verdict.better } : {}),
    },
    measured: { a: { [metric]: a.median }, b: { [metric]: b.median } },
    seeds: {
      count: trials.length,
      baseSeed: args.baseSeed,
      confidence: COMPARE_SEED_CONFIDENCE,
      method: COMPARE_SEED_METHOD,
      wins: verdict.wins,
      bWinShare: verdict.bWinShare,
      range: { a: { min: a.min, max: a.max }, b: { min: b.min, max: b.max } },
      trials: trials.map((trial) => ({
        seed: trial.seed,
        a: measuredValue(trial.result, "a", metric),
        b: measuredValue(trial.result, "b", metric),
        better: trial.result.better,
      })),
    },
    insights: {
      summary: `Measured comparison winner over ${trials.length} paired seeds: ${label}`,
      improved: winner ? [`${winner.toUpperCase()} wins ${verdict.wins[winner]} of ${decided} decided seeds on ${metric}`] : [],
      regressed: winner
        ? [`${winner === "a" ? "B" : "A"} wins ${verdict.wins[winner === "a" ? "b" : "a"]} of ${decided} decided seeds on ${metric}`]
        : [],
      drivers: winner && DRIVER_KEYS.has(metric)
        ? [{
            key: metric,
            winner,
            summary: `${winner.toUpperCase()} wins ${verdict.wins[winner]} of ${decided} decided seeds on ${metric}${interval}.`,
          }]
        : [],
    },
  };
}

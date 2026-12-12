/*
 * Distribution summaries with confidence intervals for Monte Carlo draws.
 *
 * Quantiles use the same inclusive-floor rule as the experience summary. Their intervals are distribution-free:
 * order statistics picked from the exact binomial count of draws below the quantile, equal-tailed, so they
 * hold for any shape of metric. The mean interval is the normal approximation `mean ± z * sd / sqrt(n)`.
 * An interval that the draws cannot support is null instead of a clamped bound.
 */

export type ConfidenceInterval = Readonly<{ lower: number; upper: number }>;

export type QuantileWithInterval = Readonly<{
  q: number;
  value: number;
  /** Order-statistic interval at `confidence`. Null when n is too small to bracket q. */
  interval: ConfidenceInterval | null;
}>;

export type SampleSummaryV1 = Readonly<{
  n: number;
  confidence: number;
  method: "normal-mean-order-statistic-quantiles";
  mean: number;
  sd: number;
  min: number;
  max: number;
  /** Null for n < 2. */
  meanInterval: ConfidenceInterval | null;
  quantiles: readonly QuantileWithInterval[];
}>;

/** Inverse standard normal CDF (Acklam's rational approximation, |error| < 1.2e-9). */
export function normalQuantile(p: number): number {
  if (!(p > 0 && p < 1)) throw new RangeError("normalQuantile p must be in (0, 1)");
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const low = 0.02425;
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  if (p > 1 - low) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  const q = p - 0.5;
  const r = q * q;
  return (
    ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) /
    (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1)
  );
}

function sortedFinite(values: readonly number[]): number[] {
  for (const value of values) {
    if (typeof value !== "number" || !Number.isFinite(value)) throw new RangeError("sample values must be finite numbers");
  }
  return [...values].sort((a, b) => a - b);
}

/** Inclusive-floor quantile of sorted values: index floor(q * (n - 1)). */
function floorQuantile(sorted: readonly number[], q: number): number {
  return sorted[Math.floor(q * (sorted.length - 1))]!;
}

/** Largest rank r with P(B < r) <= tail, for B ~ Binomial(n, p) and complement = 1 - p. */
function lowerBinomialRank(n: number, p: number, complement: number, tail: number): number {
  // Use the probability ratio directly so exact cutoffs (e.g. 1/8) survive. If the first
  // term is subnormal or zero, advance in log space until the cumulative mass crosses the cutoff.
  let pmf = complement ** n;
  const useLogs = pmf < 2 ** -1022;
  let logPmf = n * Math.log(complement);
  const logRatio = Math.log(p) - Math.log(complement);
  let mass = 0;
  for (let k = 0; k < n; k += 1) {
    mass += pmf;
    if (mass > tail) return k;
    if (useLogs) {
      logPmf += Math.log(n - k) - Math.log(k + 1) + logRatio;
      pmf = Math.exp(logPmf);
    } else {
      pmf = ((pmf * (n - k)) / (k + 1)) * (p / complement);
    }
  }
  return n;
}

/**
 * Order-statistic interval for quantile q. Ranks are 1-based; null when a rank falls outside 1..n.
 *
 * With B ~ Binomial(n, q) the count of draws below the quantile, [X(l), X(u)] covers it when l <= B <= u - 1.
 * l is the largest rank with P(B < l) <= alpha / 2 and u the smallest with P(B >= u) <= alpha / 2, read from the
 * exact binomial tails, so each tail holds at most alpha / 2 and moving either rank inward would break that.
 */
export function quantileInterval(sorted: readonly number[], q: number, confidence: number): ConfidenceInterval | null {
  const n = sorted.length;
  if (n < 2 || !(q > 0 && q < 1) || !(confidence > 0 && confidence < 1)) return null;
  const tail = (1 - confidence) / 2;
  const lowRank = lowerBinomialRank(n, q, 1 - q, tail);
  // P(B >= u) = P(n - B < n + 1 - u). Sum failures directly to keep small upper tails.
  const highRank = n + 1 - lowerBinomialRank(n, 1 - q, q, tail);
  if (lowRank < 1 || highRank > n) return null;
  return { lower: sorted[lowRank - 1]!, upper: sorted[highRank - 1]! };
}

/** P(X >= from) for a binomial draw, using log probabilities away from one half. */
function binomialUpperTail(n: number, from: number, p: number): number {
  // The first bisection point is also the paired verdict's threshold. At p = 1/2, every sequence
  // has probability 2^-n. Count them exactly while 2^n is finite to keep equality at the cutoff.
  if (p === 0.5 && n <= 1023) {
    let ways = 1n;
    let total = ways;
    for (let k = n; k > from; k -= 1) {
      ways = (ways * BigInt(k)) / BigInt(n - k + 1);
      total += ways;
    }
    return Number(total) / 2 ** n;
  }

  const logRatio = Math.log(p) - Math.log1p(-p);
  let logPmf = n * Math.log1p(-p);
  let probability = 0;
  for (let k = 0; k <= n; k += 1) {
    if (k >= from) probability += Math.exp(logPmf);
    logPmf += Math.log(n - k) - Math.log(k + 1) + logRatio;
  }
  return probability;
}

/** The p in (0, 1) where an increasing function of p crosses `target`, by bisection to double precision. */
function crossing(increasing: (p: number) => number, target: number): number {
  let low = 0;
  let high = 1;
  for (let i = 0; i < 200 && high - low > Number.EPSILON * high; i += 1) {
    const mid = (low + high) / 2;
    const probability = increasing(mid);
    if (probability === target) return mid;
    if (probability < target) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

/**
 * Exact two-sided (Clopper-Pearson) interval for a binomial proportion with `successes` of `trials`.
 *
 * The lower bound is the p where P(X >= successes) is (1 - confidence) / 2, and the upper bound the p where
 * P(X <= successes) is. Both tails are summed from the exact binomial terms, so each holds at most that share at
 * any true p. No successes give a lower bound of 0 and no failures an upper bound of 1. Six of six successes give a
 * 95% lower bound of 0.025^(1/6) ≈ 0.541, so a unanimous split needs at least six trials to exclude one half.
 * Throws when trials is not a positive integer, successes is not an integer in [0, trials], or confidence is
 * outside (0, 1).
 */
export function binomialProportionInterval(successes: number, trials: number, confidence = 0.95): ConfidenceInterval {
  if (!Number.isInteger(trials) || trials < 1) throw new RangeError("trials must be a positive integer");
  if (!Number.isInteger(successes) || successes < 0 || successes > trials) {
    throw new RangeError("successes must be an integer in [0, trials]");
  }
  if (!(confidence > 0 && confidence < 1)) throw new RangeError("confidence must be in (0, 1)");
  const tail = (1 - confidence) / 2;
  const lowerBound = (count: number) =>
    count === 0 ? 0 : crossing((p) => binomialUpperTail(trials, count, p), tail);
  // Reflect the lower bound for failures. At high confidence 1 - tail can round to 1.
  return { lower: lowerBound(successes), upper: 1 - lowerBound(trials - successes) };
}

/**
 * Mean, spread, quantiles, and their confidence intervals for a set of finite draws.
 * Throws on an empty set, a non-finite value, a quantile outside [0, 1], or a confidence outside (0, 1).
 */
export function summarizeSamples(
  values: readonly number[],
  options: Readonly<{ quantiles?: readonly number[]; confidence?: number }> = {},
): SampleSummaryV1 {
  const sorted = sortedFinite(values);
  const n = sorted.length;
  if (n === 0) throw new RangeError("summarizeSamples needs at least one value");
  const confidence = options.confidence ?? 0.95;
  if (!(confidence > 0 && confidence < 1)) throw new RangeError("confidence must be in (0, 1)");
  const quantiles = [...new Set(options.quantiles ?? [0.1, 0.5, 0.9])].sort((a, b) => a - b);
  for (const q of quantiles) {
    if (!(q >= 0 && q <= 1)) throw new RangeError("quantiles must be in [0, 1]");
  }
  // Mean by a scaled sum so large magnitudes do not overflow.
  const scale = Math.max(Math.abs(sorted[0]!), Math.abs(sorted[n - 1]!)) || 1;
  let scaledSum = 0;
  for (const value of sorted) scaledSum += value / scale;
  const mean = (scaledSum / n) * scale;
  let squares = 0;
  for (const value of sorted) squares += ((value - mean) / scale) ** 2;
  const sd = n > 1 ? Math.sqrt(squares / (n - 1)) * scale : 0;
  // The upper probability can round to 1 even when confidence is strictly below 1.
  const z = -normalQuantile((1 - confidence) / 2);
  const half = n > 1 ? (z * sd) / Math.sqrt(n) : null;
  return {
    n,
    confidence,
    method: "normal-mean-order-statistic-quantiles",
    mean,
    sd,
    min: sorted[0]!,
    max: sorted[n - 1]!,
    meanInterval: half === null ? null : { lower: mean - half, upper: mean + half },
    quantiles: quantiles.map((q) => ({ q, value: floorQuantile(sorted, q), interval: quantileInterval(sorted, q, confidence) })),
  };
}

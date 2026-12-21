import { constraintsWithAnchor, decidePrestigeCooldown } from "../constraints";
import { runScenario } from "../simulator";
import { canSettleCost, exactAmountSign } from "../step";
import { assertHorizonReached, type CompiledScenario } from "../types";

export type PrestigeCycleObjective = "netWorthPerHour" | "pointsPerHour";

export type PrestigeCycleDiagnosticCode = "OK" | "NO_PRESTIGE_MODEL" | "NO_RESET_IN_SCAN";

export type PrestigeCycleDiagnostic = Readonly<{
  code: PrestigeCycleDiagnosticCode;
  hasPrestigeSupport: boolean;
  resettingIntervals: number;
  totalIntervals: number;
  message: string;
}>;

export type PrestigeCycleRow = Readonly<{
  intervalSec: number;
  cycles: number;
  netWorthPerHour: string;
  pointsPerHour: string;
  breakEvenSec: number;
  stability: "stable" | "drifting";
}>;

/**
 * The row fields above are the legacy interval scan.
 * They are not counts of committed resets and not a steady state.
 */
export const legacyPrestigeCycleWarnings = [
  "stability is cycles >= 5 and is not a measured steady state",
  "breakEvenSec is min(interval, horizon) and is not a committed reset",
  "cycles is copied onto each row and is not a count of committed resets",
  "pointsPerHour counts committed points plus the reset available at the end of the interval",
] as const;

function metric(row: PrestigeCycleRow, objective: PrestigeCycleObjective): number {
  return Number(objective === "netWorthPerHour" ? row.netWorthPerHour : row.pointsPerHour);
}

const maxPrestigeScanIntervals = 100_000;

export function analyzePrestigeCycle<N, U extends string, Vars>(args: {
  scenario: CompiledScenario<N, U, Vars>;
  scan: Readonly<{ fromSec: number; toSec: number; stepSec: number }>;
  horizonSec: number;
  cycles: number;
  objective: PrestigeCycleObjective;
}): Readonly<{
  best: PrestigeCycleRow;
  rows: PrestigeCycleRow[];
  warnings: readonly string[];
  diagnostic: PrestigeCycleDiagnostic;
}> {
  const rows: PrestigeCycleRow[] = [];
  const rowHasReset: boolean[] = [];
  let sawPrestigeAction = args.scenario.model
    .actions(args.scenario.ctx, args.scenario.initial)
    .some((action) => action.kind === "prestige");
  const { fromSec, toSec, stepSec } = args.scan;
  // `interval += stepSec` never ends for a step <= 0, or once the step is below an ulp of the interval.
  if (
    !Number.isFinite(fromSec) ||
    !Number.isFinite(toSec) ||
    !Number.isFinite(stepSec) ||
    !(fromSec > 0) ||
    toSec < fromSec ||
    !(stepSec > 0)
  ) {
    throw new Error(
      `analyzePrestigeCycle scan needs finite 0 < fromSec <= toSec and stepSec > 0 (received: ${fromSec}..${toSec} step ${stepSec})`,
    );
  }
  // Index the grid so 0.1 + 0.1 + 0.1 rounding cannot skip toSec.
  const count = Math.floor((toSec - fromSec) / stepSec + 1e-9) + 1;
  // Each interval is a full run. Refuse a grid that would allocate or run more than that before starting.
  if (!Number.isFinite(count) || count > maxPrestigeScanIntervals) {
    throw new Error(
      `analyzePrestigeCycle scan ${fromSec}..${toSec} step ${stepSec} has ${count} intervals; the limit is ${maxPrestigeScanIntervals}`,
    );
  }

  const intervals: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const interval = Math.min(fromSec + i * stepSec, toSec);
    const previous = intervals.at(-1);
    if (previous !== undefined && !(interval > previous)) {
      throw new Error(`analyzePrestigeCycle scan step ${stepSec} cannot advance interval ${previous}`);
    }
    intervals.push(interval);
  }

  for (const interval of intervals) {
    let lastResetT: number | undefined;
    const run = runScenario({
      ...args.scenario,
      run: {
        ...args.scenario.run,
        durationSec: interval,
        trace: undefined,
        // The simulator reports actual commits independently of observer and milestone settings.
        onPrestigeReset(t) {
          lastResetT = t;
          args.scenario.run.onPrestigeReset?.(t);
        },
      },
    });
    // Rates divide by the interval, so a budget stop cannot stand for it.
    assertHorizonReached(run, "analyzePrestigeCycle");

    const worth = args.scenario.model.netWorth?.(args.scenario.ctx, run.end) ?? run.end.wallet.money;
    const netWorthPerHour =
      args.scenario.ctx.E.toNumber(worth.amount) / Math.max(1 / 3600, interval / 3600);

    // Points committed during the interval, plus the reset the interval ends with. A model whose reset only a
    // policy commits (the built-in prestige model under greedy) would otherwise read 0 points per hour.
    // A model that lists a prestige action gates the reset there (run length, minimum gain); count the pending
    // reward only when that action could commit it.
    const E = args.scenario.ctx.E;
    const committed = E.sub(run.end.prestige.points, run.start.prestige.points);
    const constraints = lastResetT === undefined
      ? args.scenario.constraints
      : constraintsWithAnchor(args.scenario.constraints, lastResetT);
    const ctx = constraints ? { ...args.scenario.ctx, constraints } : args.scenario.ctx;
    const resetActions = args.scenario.model.actions(ctx, run.end).filter((action) => action.kind === "prestige");
    if (resetActions.length > 0) sawPrestigeAction = true;
    const ready = (constraints?.maxActionsPerStep ?? 1) >= 1 && decidePrestigeCooldown({
      nowT: run.end.t,
      minIntervalSec: constraints?.minPrestigeIntervalSec,
      lastResetT: constraints?.lastPrestigeResetT,
    }).allowed;
    // Preview the same single-action gates as applyDecisions, without calling apply on the model.
    const canReset = ready && resetActions.some((action) => {
      if (!action.canApply(ctx, run.end)) return false;
      const cost = action.cost(ctx, run.end);
      if (!cost) return true;
      const wallet = run.end.wallet.money;
      return cost.unit.code === wallet.unit.code && E.isFinite(cost.amount) &&
        (exactAmountSign(E, cost.amount) ?? -1) >= 0 && canSettleCost(E, wallet.amount, cost.amount);
    });
    const resettable = ready && (resetActions.length === 0 || canReset);
    const pending = (resettable ? args.scenario.model.prestige?.pointsFrom(ctx, run.end) : undefined) ?? E.zero();
    const gainedPoints = E.isFinite(pending) && E.cmp(pending, E.zero()) > 0 ? E.add(committed, pending) : committed;
    const pointsPerHour =
      args.scenario.ctx.E.toNumber(gainedPoints) / Math.max(1 / 3600, interval / 3600);

    const hasReset =
      canReset ||
      lastResetT !== undefined ||
      run.end.prestige.count > run.start.prestige.count ||
      (E.isFinite(gainedPoints) && E.cmp(gainedPoints, E.zero()) > 0);

    rows.push({
      intervalSec: interval,
      cycles: args.cycles,
      netWorthPerHour: String(netWorthPerHour),
      pointsPerHour: String(pointsPerHour),
      breakEvenSec: Math.min(interval, args.horizonSec),
      stability: args.cycles >= 5 ? "stable" : "drifting",
    });
    rowHasReset.push(hasReset);
  }

  if (rows.length === 0) {
    throw new Error("No rows generated for prestige cycle analysis");
  }

  // Prefer intervals that actually commit or unlock at least one prestige reset so a 0-reset interval
  // (for example interval < minRunSec) cannot silently win as the optimal prestige cycle.
  const resettingRows = rows.filter((_, index) => rowHasReset[index]);
  const candidates = resettingRows.length > 0 ? resettingRows : rows;

  // A NaN or overflowed rate cannot rank. NaN never compares greater, so it would keep the first row.
  let best: PrestigeCycleRow | undefined;
  for (const row of candidates) {
    const value = metric(row, args.objective);
    if (!Number.isFinite(value)) continue;
    if (best === undefined || value > metric(best, args.objective)) {
      best = row;
    }
  }
  if (!best) {
    throw new Error(`analyzePrestigeCycle has no finite ${args.objective} to rank`);
  }

  const hasPrestigeSupport = Boolean(args.scenario.model.prestige) || sawPrestigeAction;
  const diagnostic: PrestigeCycleDiagnostic =
    resettingRows.length > 0
      ? {
          code: "OK",
          hasPrestigeSupport: true,
          resettingIntervals: resettingRows.length,
          totalIntervals: rows.length,
          message: `${resettingRows.length}/${rows.length} scanned intervals unlocked or committed at least one prestige reset.`,
        }
      : !hasPrestigeSupport
        ? {
            code: "NO_PRESTIGE_MODEL",
            hasPrestigeSupport: false,
            resettingIntervals: 0,
            totalIntervals: rows.length,
            message:
              "Scenario model exposes neither a prestige spec nor any prestige reset action; all scanned intervals produced 0 resets and best is a fallback row.",
          }
        : {
            code: "NO_RESET_IN_SCAN",
            hasPrestigeSupport: true,
            resettingIntervals: 0,
            totalIntervals: rows.length,
            message:
              "No scanned interval unlocked or committed a prestige reset within the scan range; best is a 0-reset fallback row.",
          };

  return { best, rows, warnings: legacyPrestigeCycleWarnings, diagnostic };
}

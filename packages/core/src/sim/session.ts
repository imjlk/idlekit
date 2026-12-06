import type { OfflineActionPolicy } from "../scenario/offlinePolicy";
import { deepClonePreservingPrototype } from "../utils/deepClone";
import { analyzeUX } from "./analysis/ux";
import { constraintsWithAnchor } from "./constraints";
import { createBoundedLog, createEventBuffer } from "./eventBuffer";
import { readGoal, shareGoalReads, shareObservation } from "./goalRead";
import {
  mergeObservations,
  observationFromLegacyEvents,
  statsFromObservation,
  type RunObservation,
} from "./observation";
import { applyOfflineSeconds, type OfflineRunResult } from "./offline";
import { offlineAbsenceForCredit, resolveOfflineSeconds } from "./offlineCredit";
import { prepareOfflineSegment, type SessionOfflinePreparer } from "./sessionOffline";
import { runScenario } from "./simulator";
import { runElapsedSec, type CompiledScenario, type RunResult, type SimContext, type SimState } from "./types";

export type { SessionOfflineCreditPolicy, SessionOfflinePreparation, SessionOfflinePreparer } from "./sessionOffline";

/**
 * Session schedule contract. TC-05 has not registered this DTO.
 * `state.t` stays the reward clock. Wall time is only on the session report.
 *
 * @evidence docs/requirements/active/session-clock.md#req-pr06-session-clock Wall elapsed, reward time, and active time are separate fields. Cap and decay do not move the next block earlier.
 * @evidenceReview docs/requirements/active/session-clock.md#req-pr06-session-clock #8327a7b Re-read the section: a completed 12-hour absence with a 1-hour cap stays elapsed 43200 and credited 3600, a gap cut by a stop reports only the absence that earned its stepped reward, and state.t is not rewritten to wall time. The until-copy sentence and the prepareOffline paragraph are about simulateSessionPattern, not this name.
 */
export const sessionClockContract = "idlekit.session-clock" as const;

export type SessionPatternId =
  | "always-on"
  | "short-bursts"
  | "twice-daily"
  | "offline-heavy"
  | "weekend-marathon";

export type SessionOffsetBlock = Readonly<{
  day: number;
  startOffsetSec: number;
  durationSec: number;
}>;

export type SessionPatternSpec = Readonly<{
  id: SessionPatternId;
  /** Number of schedule-relative days, as a positive integer. */
  days: number;
  /** Opt-in offsets in seconds. Absent means the preset named by `id`. */
  schedule?: readonly SessionOffsetBlock[];
}>;

export type SessionStopReason = "horizon" | "until" | "goal";

export type SessionClock = Readonly<{
  /**
   * Wall length of this segment. A gap cut by a stop ends where its stepped reward was earned.
   * An active block cut by maxSteps keeps its planned length; credited and active stay short.
   */
  elapsedSec: number;
  /** Reward seconds actually stepped. */
  creditedSec: number;
  activeSec: number;
  /** Reward seconds removed by offline cap or decay. Not a step-budget shortfall. */
  lostRewardSec: number;
}>;

export type SessionSegment<N, U extends string, Vars> =
  | Readonly<{
      kind: "active";
      day: number;
      startT: number;
      endT: number;
      durationSec: number;
      wallStartT: number;
      wallEndT: number;
      clock: SessionClock;
      /** The clock view this segment's model calls read. Set only when the model declares `clocks.respondsTo`. */
      clocks?: SimContext<N, U, Vars>["clocks"];
      run: RunResult<N, U, Vars>;
    }>
  | Readonly<{
      kind: "offline";
      day: number;
      startT: number;
      endT: number;
      durationSec: number;
      wallStartT: number;
      wallEndT: number;
      clock: SessionClock;
      clocks?: SimContext<N, U, Vars>["clocks"];
      run: OfflineRunResult<N, U, Vars>;
    }>;

export type SessionRunResult<N, U extends string, Vars> = Readonly<{
  pattern: SessionPatternSpec;
  start: SimState<N, U, Vars>;
  end: SimState<N, U, Vars>;
  run: RunResult<N, U, Vars>;
  segments: readonly SessionSegment<N, U, Vars>[];
  summary: Readonly<{
    days: number;
    /** Distinct schedule-relative days containing stepped active time. */
    activeDays: number;
    activeBlocks: number;
    /** Active reward seconds. Equal to `activeSec`. */
    totalActiveSec: number;
    /**
     * Stepped offline reward seconds.
     * This is not the wall absence when cap or decay applies.
     */
    totalOfflineSec: number;
    elapsedSec: number;
    horizonSec: number;
    activeSec: number;
    offlineElapsedSec: number;
    offlineCreditedSec: number;
    lostRewardSec: number;
    /** `end.t - start.t`. Reward time, not wall time. */
    rewardSec: number;
    offlineActions: OfflineActionPolicy["mode"];
    /**
     * Active blocks cut short by `run.maxSteps`. That budget is per block.
     * The session continues with the next scheduled block. Offline gaps do not take it.
     * Wall time still reaches the block's planned end; the unsimulated rest is not
     * offline time and does not advance the reward clock.
     */
    budgetStops: number;
    stop: Readonly<{ reason: SessionStopReason }>;
  }>;
}>;

type ActiveBlock = SessionOffsetBlock;

function buildBlocks(pattern: SessionPatternSpec): ActiveBlock[] {
  const blocks: ActiveBlock[] = [];
  for (let day = 0; day < pattern.days; day += 1) {
    switch (pattern.id) {
      case "always-on": {
        blocks.push({ day, startOffsetSec: 0, durationSec: 86400 });
        break;
      }
      case "short-bursts": {
        const gap = (16 * 3600) / 10;
        for (let i = 0; i < 10; i += 1) {
          blocks.push({ day, startOffsetSec: Math.round(i * gap), durationSec: 60 });
        }
        break;
      }
      case "twice-daily": {
        blocks.push({ day, startOffsetSec: 0, durationSec: 1800 });
        blocks.push({ day, startOffsetSec: 12 * 3600, durationSec: 1800 });
        break;
      }
      case "offline-heavy": {
        blocks.push({ day, startOffsetSec: 0, durationSec: 300 });
        break;
      }
      case "weekend-marathon": {
        const weekday = day % 7;
        if (weekday >= 5) {
          blocks.push({ day, startOffsetSec: 0, durationSec: 7200 });
          blocks.push({ day, startOffsetSec: 12 * 3600, durationSec: 7200 });
        } else {
          blocks.push({ day, startOffsetSec: 0, durationSec: 300 });
        }
        break;
      }
      default:
        return [];
    }
  }
  return blocks.sort((a, b) => a.day * 86400 + a.startOffsetSec - (b.day * 86400 + b.startOffsetSec));
}

/** Throws when an opt-in offset list is empty, negative, overlapping, or outside the horizon. */
export function assertSessionSchedule(pattern: SessionPatternSpec): SessionOffsetBlock[] {
  if (!Number.isInteger(pattern.days) || pattern.days <= 0) {
    throw new Error("session days must be a positive integer");
  }
  const schedule = pattern.schedule;
  if (!schedule || schedule.length === 0) {
    throw new Error("session schedule is empty");
  }
  const horizon = pattern.days * 86400;
  const blocks = schedule.map((block) => {
    if (!Number.isInteger(block.day) || block.day < 0) {
      throw new Error("session schedule day must be an integer >= 0");
    }
    if (!Number.isFinite(block.startOffsetSec) || block.startOffsetSec < 0) {
      throw new Error("session schedule offset must be finite and >= 0");
    }
    if (!Number.isFinite(block.durationSec) || !(block.durationSec > 0)) {
      throw new Error("session schedule duration must be finite and > 0");
    }
    const start = block.day * 86400 + block.startOffsetSec;
    const end = start + block.durationSec;
    if (end > horizon) throw new Error("session schedule block ends after the horizon");
    return { day: block.day, startOffsetSec: block.startOffsetSec, durationSec: block.durationSec };
  });
  const ordered = [...blocks].sort(
    (a, b) => a.day * 86400 + a.startOffsetSec - (b.day * 86400 + b.startOffsetSec),
  );
  for (let i = 1; i < ordered.length; i += 1) {
    const prev = ordered[i - 1]!;
    const next = ordered[i]!;
    const prevEnd = prev.day * 86400 + prev.startOffsetSec + prev.durationSec;
    const nextStart = next.day * 86400 + next.startOffsetSec;
    if (nextStart < prevEnd) throw new Error("session schedule blocks overlap");
  }
  return ordered;
}

/**
 * Active blocks for a preset or an explicit schedule. Wall time is day * 86400 + offset.
 *
 * @evidence docs/requirements/active/reset-cycle-analysis.md#req-pr11-session-reset Reset policy analysis reads the active wall spans from these blocks.
 * @evidenceReview docs/requirements/active/reset-cycle-analysis.md#req-pr11-session-reset #0ea6f15 Re-read the section: a twice-daily day has active spans [0, 1800) and [43200, 45000), which are these blocks.
 */
export function sessionActiveBlocks(pattern: SessionPatternSpec): readonly SessionOffsetBlock[] {
  if (pattern.schedule) return assertSessionSchedule(pattern);
  if (!Number.isInteger(pattern.days) || pattern.days <= 0) {
    throw new Error("session days must be a positive integer");
  }
  return buildBlocks(pattern);
}

function modelReadsClocks<N, U extends string, Vars>(scenario: CompiledScenario<N, U, Vars>): boolean {
  return (scenario.model.clocks?.respondsTo?.length ?? 0) > 0;
}

function withClocks<N, U extends string, Vars>(
  scenario: CompiledScenario<N, U, Vars>,
  wallT: number,
  wallEndT: number,
  rewardT: number,
  activeT: number,
): CompiledScenario<N, U, Vars> {
  if (!modelReadsClocks(scenario)) return scenario;
  return {
    ...scenario,
    ctx: {
      ...scenario.ctx,
      clocks: { wallT, wallEndT, rewardT, activeT },
    },
  };
}

/**
 * One continued play. Wall time follows the schedule. `state.t` stays reward time.
 * A later call is fresh only when the caller supplies a new strategy instance.
 * An `until` or goal stop inside an offline gap ends that gap at the smallest wall absence
 * whose cap- and decay-adjusted reward reaches the stepped reward, not at the scheduled gap end.
 *
 * @evidence docs/requirements/active/session-clock.md#req-pr06-session-clock Schedules the next block on wall time and reports elapsed, credited, and active time separately.
 * @evidenceReview docs/requirements/active/session-clock.md#req-pr06-session-clock #8327a7b Re-read the section: prepareOffline runs through prepareOfflineSegment once per nonempty gap before applyOfflineSeconds, its model, stepSec and credit policy reach only that gap while the requested absence is the difference between schedule offsets, and credited and lost seconds come from the prepared policy; cap and decay do not pull the next active block forward, policy none does not call decide, until is read once per committed state on a copy of it, goals stop only once every goal is reached, a stop inside an offline gap ends that gap at the smallest absence whose cap- and decay-adjusted reward reaches the stepped reward, and maxSteps is a per-block budget counted in budgetStops, after which wall time still reaches the planned block end without crediting the rest as offline time.
 */
export function simulateSessionPattern<N, U extends string, Vars>(args: {
  scenario: CompiledScenario<N, U, Vars>;
  pattern: SessionPatternSpec;
  seed?: number;
  /** Select a model, step and credit policy for each absence while retaining session accounting. */
  prepareOffline?: SessionOfflinePreparer<N, U, Vars>;
}): SessionRunResult<N, U, Vars> {
  if (args.prepareOffline !== undefined && typeof args.prepareOffline !== "function") {
    throw new TypeError("prepareOffline must be a function");
  }
  const sc = args.seed === undefined ? args.scenario : { ...args.scenario, ctx: { ...args.scenario.ctx, seed: args.seed } };
  const start = sc.initial;
  const horizonSec = args.pattern.days * 86400;
  const startT = start.t;
  const segments: SessionSegment<N, U, Vars>[] = [];
  // The caller's trace budgets bound the whole session, not each block.
  const traceBudget = sc.run.trace?.maxPoints;
  const actionBudget = sc.run.trace?.maxActions;
  const trace = createBoundedLog<SimState<N, U, Vars>>(traceBudget, "session trace.maxPoints");
  const actionsLog = createBoundedLog<{ t: number; elapsedSec: number; actionId: string; label?: string; bulkSize?: number }>(actionBudget, "session trace.maxActions");
  let lastTraceT: number | undefined;
  let segmentTraceDropped = 0;
  let segmentActionsDropped = 0;
  const eventBuffer = createEventBuffer<N>({
    enabled: sc.run.eventLog?.enabled ?? true,
    maxEvents: sc.run.eventLog?.maxEvents,
  });
  const segmentObservations: RunObservation[] = [];
  let state = start;
  let lastResetT: number | undefined;
  // Schedule on relative seconds so rounding absolute timestamps cannot create or erase a gap.
  let wallOffset = 0;
  let activeSec = 0;
  let offlineElapsedSec = 0;
  let offlineCreditedSec = 0;
  let lostRewardSec = 0;
  let activeDays = 0;
  let countedDayEnd = 0;
  let activeBlocks = 0;
  let budgetStops = 0;
  let stopReason: SessionStopReason = "horizon";
  const actionPolicy = sc.run.offline?.actions ?? { mode: "legacy-all" as const };
  const originalUntil = sc.run.until;
  // Segment recorders and the session stop read one answer per goal and committed state.
  const goals = shareGoalReads(sc.run.goals ?? []);
  // A goal stays reached once met. Goals stop the session only when every goal is reached.
  const reachedGoals = new Set<number>();
  const allGoalsReached = () => goals.length > 0 && reachedGoals.size === goals.length;
  // The runner's last call reads the segment's end state. Classify from it: until may hold only once.
  let untilMet = false;
  // The next segment starts from that same state. Read until once per committed state, on a copy
  // like a goal, so its write cannot reach the economy or a goal reading the same state.
  const untilAnswers = new WeakMap<object, boolean>();
  const readUntil = (next: SimState<N, U, Vars>): boolean => {
    if (originalUntil === undefined) return false;
    const known = untilAnswers.get(next);
    if (known !== undefined) return known;
    const met = Boolean(originalUntil(deepClonePreservingPrototype(next)));
    untilAnswers.set(next, met);
    return met;
  };
  const stopFn =
    originalUntil !== undefined || goals.length > 0
      ? (next: SimState<N, U, Vars>) => {
          goals.forEach((goal, i) => {
            if (!reachedGoals.has(i) && readGoal(goal, next)) reachedGoals.add(i);
          });
          untilMet = readUntil(next);
          return untilMet || allGoalsReached();
        }
      : undefined;

  // Segment recorders share one ledger: the caller's caps cover the session, and the observer
  // hears a milestone key once. A reached goal is not passed to a later segment.
  const shared = shareObservation(sc.run.observation);
  const onPrestigeReset = (t: number) => {
    lastResetT = t;
    sc.run.onPrestigeReset?.(t);
  };
  // Each segment starts from the last committed reset of an earlier segment.
  // Its recorder reads only goals still open. The merge keeps an earlier segment's reached sample.
  const segmentScenario = (wallStart: number, wallEnd: number): CompiledScenario<N, U, Vars> => {
    const base = withClocks(sc, wallStart, wallEnd, state.t, activeSec);
    const openGoals = goals.filter((_, i) => !reachedGoals.has(i));
    return {
      ...base,
      ...(lastResetT !== undefined ? { constraints: constraintsWithAnchor(base.constraints, lastResetT) } : {}),
      run: { ...base.run, onPrestigeReset, observation: shared.observation, ...(sc.run.goals ? { goals: openGoals } : {}) },
    };
  };

  const retainRun = (run: RunResult<N, U, Vars>) => {
    segmentObservations.push(
      run.observation ??
        observationFromLegacyEvents({
          startT: run.start.t,
          endT: run.end.t,
          events: run.events,
        }),
    );
    eventBuffer.pushRun(run);
  };

  const classify = (): SessionStopReason | undefined => {
    if (untilMet) return "until";
    if (allGoalsReached()) return "goal";
    return undefined;
  };

  const appendOffline = (endOffset: number, nextActiveBlock: SessionOffsetBlock | null) => {
    if (stopReason !== "horizon" || !(wallOffset < endOffset)) return;
    // Every gap carries the wall day on which it starts, as an active segment does.
    const day = Math.floor(wallOffset / 86400);
    const requested = endOffset - wallOffset;
    const wallStart = startT + wallOffset;
    const wallEnd = startT + endOffset;
    let segment = segmentScenario(wallStart, wallEnd);
    const prepared = prepareOfflineSegment({ scenario: segment, state, seconds: requested,
      wallStartT: wallStart, wallEndT: wallEnd, nextActiveBlock, prepare: args.prepareOffline });
    if (prepared.model !== segment.model) {
      // A replacement declares its own clock needs; the active model's declaration must not leak.
      const { clocks: _clocks, ...ctx } = segment.ctx;
      segment = withClocks({ ...segment, ctx, model: prepared.model }, wallStart, wallEnd, state.t, activeSec);
    }
    const offlineRun = applyOfflineSeconds({
      scenario: segment,
      seconds: requested,
      options: {
        fromState: state,
        actions: actionPolicy,
        fast: sc.run.fast,
        eventLog: {
          enabled: sc.run.eventLog?.enabled ?? true,
          maxEvents: sc.run.eventLog?.maxEvents,
        },
        stepSec: prepared.stepSec,
        policy: prepared.policy,
        ...(stopFn ? { until: stopFn } : {}),
      },
    });
    const credited = offlineRun.offline.simulatedSec;
    // A stop inside the gap ends it at the smallest absence that earns the stepped reward.
    // Read the stop from the end state: a run that met it with no effective seconds left,
    // or none at all, reports duration first. A gap that does not stop keeps its wall end.
    const reason = classify();
    const absence = reason ? offlineAbsenceForCredit(credited, requested, prepared.policy) : requested;
    const gapEndOffset = absence === requested ? endOffset : wallOffset + absence;
    const effective =
      absence === requested ? offlineRun.offline.effectiveSec : resolveOfflineSeconds(absence, prepared.policy).effectiveSec;
    const lost = Math.max(0, absence - effective);
    offlineElapsedSec += absence;
    offlineCreditedSec += credited;
    lostRewardSec += lost;
    retainRun(offlineRun);
    // A policy that calls the strategy applies actions while away. They are session rows too.
    for (const row of offlineRun.actionsLog ?? []) {
      actionsLog.push({
        ...row,
        elapsedSec: activeSec + offlineCreditedSec - credited + (row.elapsedSec ?? row.t - offlineRun.start.t),
      });
    }
    segmentActionsDropped += offlineRun.actionsLogMeta?.dropped ?? 0;
    segments.push({
      kind: "offline",
      day,
      startT: state.t,
      endT: offlineRun.end.t,
      durationSec: credited,
      wallStartT: wallStart,
      wallEndT: startT + gapEndOffset,
      clock: {
        elapsedSec: absence,
        creditedSec: credited,
        activeSec: 0,
        lostRewardSec: lost,
      },
      ...(segment.ctx.clocks ? { clocks: segment.ctx.clocks } : {}),
      run: offlineRun,
    });
    state = offlineRun.end;
    wallOffset = gapEndOffset;
    if (reason) stopReason = reason;
  };

  const blocks = sessionActiveBlocks(args.pattern);
  if (blocks.length === 0) throw new Error(`unknown session preset: ${args.pattern.id}`);
  for (const block of blocks) {
    if (stopReason !== "horizon") break;
    const scheduledStart = block.day * 86400 + block.startOffsetSec;
    appendOffline(scheduledStart, block);
    if (stopReason !== "horizon") break;

    const wallStart = startT + scheduledStart;
    const plannedEnd = startT + (scheduledStart + block.durationSec);
    const segment = segmentScenario(wallStart, plannedEnd);
    const activeRun = runScenario({
      ...segment,
      initial: state,
      run: {
        ...segment.run,
        durationSec: block.durationSec,
        trace: { ...sc.run.trace, everySteps: 1, keepActionsLog: true },
        eventLog: {
          enabled: sc.run.eventLog?.enabled ?? true,
          maxEvents: sc.run.eventLog?.maxEvents,
        },
        ...(stopFn ? { until: stopFn } : {}),
      },
    });
    // Tick seconds, not the t difference, which rounds at a large state.t.
    const simulated = runElapsedSec(activeRun);
    activeSec += simulated;
    if (simulated > 0) {
      // Blocks are ordered. Count the covered days in [start, stepped end) once across visits.
      const firstDay = block.day + Math.floor(block.startOffsetSec / 86400);
      const startInDay = block.startOffsetSec % 86400;
      const endDay = firstDay + Math.ceil((startInDay + Math.min(simulated, block.durationSec)) / 86400);
      activeDays += endDay - Math.max(firstDay, countedDayEnd);
      countedDayEnd = endDay;
    }
    activeBlocks += 1;
    if (activeRun.stop?.reason === "budget") budgetStops += 1;
    retainRun(activeRun);
    const points = activeRun.trace ?? [];
    const skip = points.length > 0 && points[0]!.t === lastTraceT ? 1 : 0;
    for (let i = skip; i < points.length; i += 1) {
      trace.push(points[i]!);
    }
    // A block that starts where the last one ended offers that point again. Count it once,
    // also when the block's own budget dropped it.
    const offered = (activeRun.traceLog?.totalSeen ?? points.length) - (activeRun.start.t === lastTraceT ? 1 : 0);
    segmentTraceDropped += offered - (points.length - skip);
    lastTraceT = activeRun.end.t;
    for (const row of activeRun.actionsLog ?? []) {
      actionsLog.push({
        ...row,
        elapsedSec: activeSec + offlineCreditedSec - simulated + (row.elapsedSec ?? row.t - activeRun.start.t),
      });
    }
    segmentActionsDropped += activeRun.actionsLogMeta?.dropped ?? 0;
    // Completed and budget-limited visits both occupy their full scheduled wall interval.
    const runStop = activeRun.stop?.reason;
    const wallDuration = runStop === "duration" || runStop === "budget" ? block.durationSec : simulated;
    wallOffset = scheduledStart + wallDuration;
    segments.push({
      kind: "active",
      // The wall day on which the visit starts; a block offset past midnight belongs to a later day.
      day: Math.floor(scheduledStart / 86400),
      startT: activeRun.start.t,
      endT: activeRun.end.t,
      durationSec: simulated,
      wallStartT: wallStart,
      wallEndT: startT + wallOffset,
      clock: {
        elapsedSec: wallDuration,
        creditedSec: simulated,
        activeSec: simulated,
        lostRewardSec: 0,
      },
      ...(segment.ctx.clocks ? { clocks: segment.ctx.clocks } : {}),
      run: activeRun,
    });
    state = activeRun.end;
    const reason = classify();
    if (reason) stopReason = reason;
  }

  if (stopReason === "horizon") {
    appendOffline(horizonSec, null);
  }

  const merged = mergeObservations(segmentObservations);
  // An earlier segment lists a goal it did not reach. Drop it when a later segment dropped it under the cap.
  const observation =
    shared.ledger.droppedGoals.size > 0
      ? { ...merged, goals: merged.goals.filter((goal) => !shared.ledger.droppedGoals.has(goal.id)) }
      : merged;
  const stats = statsFromObservation(observation);
  const retained = eventBuffer.snapshot();
  const traced = trace.snapshot();
  const logged = actionsLog.snapshot();
  const run: RunResult<N, U, Vars> = {
    start,
    end: state,
    events: retained.events,
    eventTimeline: retained.eventTimeline,
    trace: traced.items,
    actionsLog: logged.items,
    stats,
    uxFlags: analyzeUX(stats),
    observation,
    ...(traceBudget !== undefined
      ? {
          traceLog: {
            maxPoints: traceBudget,
            totalSeen: traced.totalSeen + segmentTraceDropped,
            dropped: traced.dropped + segmentTraceDropped,
            retained: traced.retained,
          },
        }
      : {}),
    ...(actionBudget !== undefined
      ? {
          actionsLogMeta: {
            maxActions: actionBudget,
            totalSeen: logged.totalSeen + segmentActionsDropped,
            dropped: logged.dropped + segmentActionsDropped,
            retained: logged.retained,
          },
        }
      : {}),
    eventLog: retained.eventLog,
  };

  return {
    pattern: args.pattern,
    start,
    end: state,
    run,
    segments,
    summary: {
      days: args.pattern.days,
      activeDays,
      activeBlocks,
      totalActiveSec: activeSec,
      totalOfflineSec: offlineCreditedSec,
      elapsedSec: wallOffset,
      horizonSec,
      activeSec,
      offlineElapsedSec,
      offlineCreditedSec,
      lostRewardSec,
      rewardSec: state.t - startT,
      offlineActions: actionPolicy.mode,
      budgetStops,
      stop: { reason: stopReason },
    },
  };
}

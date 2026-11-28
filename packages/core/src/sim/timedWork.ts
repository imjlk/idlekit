export interface TimedWorkHooks<S> {
  /** Next completion timestamp on the caller's clock. Return null for an empty slot. */
  dueAt: (state: S) => number | null;
  /** Advance an uninterrupted interval. The callbacks share the latest state. */
  advance: (state: S, from: number, to: number) => S;
  /** Settle a completed job and clear it or schedule the next one strictly after at. */
  complete: (state: S, at: number) => S;
}

/** Accrue through each deadline, settle it once, then accrue at the updated rate. */
export function advanceTimedWork<S>(state: S, from: number, to: number, hooks: TimedWorkHooks<S>): S {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) {
    throw new RangeError("timed work needs an ordered interval with finite endpoints");
  }
  let cursor = from;
  let due = hooks.dueAt(state);
  while (due !== null) {
    if (!Number.isFinite(due)) throw new RangeError("timed work deadline must be finite");
    if (due > to) break;
    // An overdue job in a restored save pays at resume, before further accrual.
    const at = Math.max(cursor, due);
    if (at > cursor) state = hooks.advance(state, cursor, at);
    state = hooks.complete(state, at);
    cursor = at;
    due = hooks.dueAt(state);
    if (due !== null && due <= cursor) throw new RangeError("completion must clear the job or advance its deadline");
  }
  return cursor < to ? hooks.advance(state, cursor, to) : state;
}

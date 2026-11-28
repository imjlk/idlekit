import { describe, expect, it } from "bun:test";
import { createNumberEngine } from "../engine/breakInfinity";
import { runScenario } from "./simulator";
import type { Action, CompiledScenario } from "./types";
import { advanceTimedWork, type TimedWorkHooks } from "./timedWork";

type Workshop = { due: number | null; completed: number; stock: number; rate: number };
const started: Workshop = { due: 45, completed: 0, stock: 0, rate: 1 };
const hooks: TimedWorkHooks<Workshop> = {
  dueAt: state => state.due,
  advance: (state, from, to) => ({ ...state, stock: state.stock + state.rate * (to - from) }),
  complete: (state, at) => ({
    ...state, due: state.completed === 0 ? at + 5 : null, stock: state.stock + 19,
    completed: state.completed + 1, rate: state.rate + 1,
  }),
};

describe("advanceTimedWork", () => {
  it("charges a simulator action once and pays a job finishing in a later run", () => {
    const unit = { code: "COIN" } as const;
    type Job = { due: number | null };
    const start: Action<number, "COIN", Job> = {
      id: "start", kind: "buy", cost: () => ({ unit, amount: 4 }),
      canApply: (_, s) => s.vars.due === null,
      apply: (_, s) => ({ ...s, vars: { due: s.t + 45 } }),
    };
    const sc: CompiledScenario<number, "COIN", Job> = {
      ctx: { E: createNumberEngine(), unit, tickPolicy: { mode: "drop" } },
      initial: { t: 0, wallet: { money: { unit, amount: 5 }, bucket: 0 }, maxMoneyEver: { unit, amount: 5 },
        prestige: { count: 0, points: 0, multiplier: 1 }, vars: { due: null } },
      model: {
        id: "workshop", version: 1, income: () => ({ unit, amount: 0 }), actions: () => [start],
        evolve: (_, s, dt) => advanceTimedWork(s, s.t, s.t + dt, {
          dueAt: v => v.vars.due, advance: v => v,
          complete: v => ({ ...v, vars: { due: null }, wallet: { ...v.wallet, money: { unit, amount: v.wallet.money.amount + 19 } } }),
        }),
      },
      strategy: { id: "buyer", decide: () => [{ action: start }] },
      run: { durationSec: 44, stepSec: 10 },
    };
    const pending = runScenario(sc).end;
    expect(pending.wallet.money.amount).toBe(1);
    expect(pending.vars.due).toBe(45);
    const paid = runScenario({ ...sc, initial: pending, run: { durationSec: 1, stepSec: 1 } }).end;
    expect(paid.wallet.money.amount).toBe(20);
    expect(paid.vars.due).toBeNull();
  });

  it("settles at the deadline on live state and resumes a saved job without a second payout", () => {
    const paused = advanceTimedWork(started, 0, 44, hooks);
    expect(paused).toEqual({ due: 45, completed: 0, stock: 44, rate: 1 });
    const resumed: Workshop = JSON.parse(JSON.stringify(paused));
    const completed = advanceTimedWork(resumed, 44, 45, hooks);
    expect(completed).toEqual({ due: 50, completed: 1, stock: 64, rate: 2 });
    expect(advanceTimedWork(completed, 45, 45, hooks)).toEqual(completed);
    expect(advanceTimedWork(started, 0, 60, hooks)).toEqual(advanceTimedWork(completed, 45, 60, hooks));
    expect(advanceTimedWork(started, 0, 60, hooks)).toEqual({ due: null, completed: 2, stock: 123, rate: 3 });
    expect(started.stock).toBe(0);
  });

  it("settles an overdue job at resume and accepts cancellation by clearing the slot", () => {
    expect(advanceTimedWork(started, 60, 60, hooks)).toEqual({ due: 65, completed: 1, stock: 19, rate: 2 });
    expect(advanceTimedWork({ ...started, due: null }, 44, 60, hooks).completed).toBe(0);
  });

  it("rejects invalid intervals, deadlines and non-advancing follow-up work", () => {
    expect(() => advanceTimedWork(started, 10, 8, hooks)).toThrow();
    expect(() => advanceTimedWork(started, 0, Infinity, hooks)).toThrow();
    expect(() => advanceTimedWork({ ...started, due: NaN }, 0, 1, hooks)).toThrow();
    expect(() => advanceTimedWork(started, 0, 45, { ...hooks, complete: state => state })).toThrow();
  });
});

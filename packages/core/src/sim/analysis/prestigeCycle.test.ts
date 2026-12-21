import { describe, expect, it } from "bun:test";
import { createNumberEngine } from "../../engine/breakInfinity";
import type { CompiledScenario } from "../types";
import { analyzePrestigeCycle, legacyPrestigeCycleWarnings } from "./prestigeCycle";

function makeScenario(maxSteps?: number): CompiledScenario<number, "COIN", Record<string, unknown>> {
  const E = createNumberEngine();
  const unit = { code: "COIN" as const };
  return {
    ctx: { E, unit, tickPolicy: { mode: "drop" }, stepSec: 1 },
    model: {
      id: "m",
      version: 1,
      income: () => ({ unit, amount: 1 }),
      actions: () => [],
    },
    initial: {
      t: 0,
      wallet: { money: { unit, amount: 0 }, bucket: 0 },
      maxMoneyEver: { unit, amount: 0 },
      prestige: { count: 0, points: 0, multiplier: 1 },
      vars: {},
    },
    run: { stepSec: 1, durationSec: 100, ...(maxSteps !== undefined ? { maxSteps } : {}) },
  };
}

describe("analyzePrestigeCycle", () => {
  it("rates each interval over its whole duration", () => {
    const out = analyzePrestigeCycle({
      scenario: makeScenario(),
      scan: { fromSec: 3600, toSec: 3600, stepSec: 1 },
      horizonSec: 3600,
      cycles: 1,
      objective: "netWorthPerHour",
    });

    expect(out.best.netWorthPerHour).toBe("3600");
  });

  it("rejects an interval that maxSteps cut short", () => {
    expect(() =>
      analyzePrestigeCycle({
        scenario: makeScenario(60),
        scan: { fromSec: 3600, toSec: 3600, stepSec: 1 },
        horizonSec: 3600,
        cycles: 1,
        objective: "netWorthPerHour",
      }),
    ).toThrow("analyzePrestigeCycle exceeded maxSteps (60)");
  });
});

describe("analyzePrestigeCycle scan edges", () => {
  const analyze = (
    scan: { fromSec: number; toSec: number; stepSec: number },
    scenario = makeScenario(),
  ) =>
    analyzePrestigeCycle({ scenario, scan, horizonSec: 3600, cycles: 1, objective: "netWorthPerHour" });

  // Each of these looped forever or ranked a zero-length interval.
  it.each([
    [{ fromSec: 60, toSec: 120, stepSec: 0 }],
    [{ fromSec: 60, toSec: 120, stepSec: -1 }],
    [{ fromSec: 60, toSec: 120, stepSec: Number.NaN }],
    [{ fromSec: 60, toSec: Number.POSITIVE_INFINITY, stepSec: 60 }],
    [{ fromSec: 0, toSec: 120, stepSec: 60 }],
    [{ fromSec: 120, toSec: 60, stepSec: 60 }],
  ])("rejects scan %p", (scan) => {
    expect(() => analyze(scan)).toThrow("analyzePrestigeCycle scan needs finite");
  });

  it("rejects a step below an ulp of the interval", () => {
    expect(() => analyze({ fromSec: 1e18, toSec: 1e18 + 4096, stepSec: 1 })).toThrow(
      "analyzePrestigeCycle scan step 1 cannot advance interval",
    );
  });

  it("refuses a grid too large to run before allocating it", () => {
    expect(() => analyze({ fromSec: 1, toSec: 3600, stepSec: 1e-9 })).toThrow("intervals; the limit is 100000");
  });

  it("keeps toSec when the step does not add up exactly", () => {
    const out = analyze({ fromSec: 0.1, toSec: 0.3, stepSec: 0.1 });
    expect(out.rows.map((row) => row.intervalSec)).toEqual([0.1, 0.2, 0.3]);
  });

  it("does not rank a NaN rate", () => {
    const base = makeScenario();
    const unit = base.ctx.unit;
    let calls = 0;
    // The first interval's worth is NaN; the later ones are finite.
    const scenario = {
      ...base,
      model: { ...base.model, netWorth: (_ctx: unknown, s: { wallet: { money: { amount: number } } }) => ({ unit, amount: calls++ === 0 ? Number.NaN : s.wallet.money.amount }) },
    };
    const out = analyze({ fromSec: 60, toSec: 120, stepSec: 60 }, scenario as typeof base);
    expect(out.rows[0]?.netWorthPerHour).toBe("NaN");
    expect(out.best.intervalSec).toBe(60 * 2);
  });
});

describe("analyzePrestigeCycle 0-reset interval exclusion", () => {
  it("excludes 0-reset intervals below minRunSec when valid resetting intervals exist", () => {
    const E = createNumberEngine();
    const unit = { code: "COIN" as const };
    const minRunSec = 600;
    const scenario: CompiledScenario<number, "COIN", Record<string, unknown>> = {
      ctx: { E, unit, tickPolicy: { mode: "drop" }, stepSec: 1 },
      model: {
        id: "prestige-gate-test",
        version: 1,
        // Higher netWorthPerHour on short runs (540s) than longer runs (600s..1800s) due to diminishing returns.
        income: (_ctx, s) => ({ unit, amount: s.t < 540 ? 100 : 10 }),
        actions: () => [
          {
            id: "prestige.reset",
            kind: "prestige",
            canApply: (_ctx, s) => s.t >= minRunSec,
            cost: () => ({ unit, amount: 0 }),
            apply: (_ctx, s) => ({
              ...s,
              prestige: { count: s.prestige.count + 1, points: s.prestige.points + 10, multiplier: s.prestige.multiplier + 1 },
            }),
          },
        ],
        prestige: {
          pointsFrom: (_ctx, s) => (s.t >= minRunSec ? Math.floor(s.t / 60) : 0),
          multiplierFrom: (_ctx, pts) => 1 + pts * 0.1,
          resetState: (_ctx, s) => s,
        },
      },
      initial: {
        t: 0,
        wallet: { money: { unit, amount: 0 }, bucket: 0 },
        maxMoneyEver: { unit, amount: 0 },
        prestige: { count: 0, points: 0, multiplier: 1 },
        vars: {},
      },
      run: { stepSec: 1, durationSec: 1800 },
    };

    const out = analyzePrestigeCycle({
      scenario,
      scan: { fromSec: 300, toSec: 1800, stepSec: 60 },
      horizonSec: 3600,
      cycles: 10,
      objective: "netWorthPerHour",
    });

    const row540 = out.rows.find((r) => r.intervalSec === 540);
    expect(row540?.pointsPerHour).toBe("0");
    expect(out.best.intervalSec).toBeGreaterThanOrEqual(minRunSec);
    expect(Number(out.best.pointsPerHour)).toBeGreaterThan(0);
  });

  it("falls back to scanned rows when no interval in the range commits or unlocks a reset", () => {
    const E = createNumberEngine();
    const unit = { code: "COIN" as const };
    const scenario: CompiledScenario<number, "COIN", Record<string, unknown>> = {
      ctx: { E, unit, tickPolicy: { mode: "drop" }, stepSec: 1 },
      model: {
        id: "prestige-unreachable",
        version: 1,
        income: () => ({ unit, amount: 1 }),
        actions: () => [
          {
            id: "prestige.reset",
            kind: "prestige",
            canApply: () => false,
            cost: () => ({ unit, amount: 0 }),
            apply: (_ctx, s) => s,
          },
        ],
        prestige: {
          pointsFrom: () => 5,
          multiplierFrom: (_ctx, pts) => 1 + pts * 0.1,
          resetState: (_ctx, s) => s,
        },
      },
      initial: {
        t: 0,
        wallet: { money: { unit, amount: 0 }, bucket: 0 },
        maxMoneyEver: { unit, amount: 0 },
        prestige: { count: 0, points: 0, multiplier: 1 },
        vars: {},
      },
      run: { stepSec: 1, durationSec: 300 },
    };

    const out = analyzePrestigeCycle({
      scenario,
      scan: { fromSec: 60, toSec: 180, stepSec: 60 },
      horizonSec: 3600,
      cycles: 5,
      objective: "netWorthPerHour",
    });

    expect(out.best.pointsPerHour).toBe("0");
    expect(out.warnings).toHaveLength(4);
  });

  it("does not rank resets blocked by a cooldown or payment and never applies a preview", () => {
    const base = makeScenario();
    const scan = (cost: number, cooldown: number) => analyzePrestigeCycle({
      scenario: {
        ...base,
        constraints: { minPrestigeIntervalSec: cooldown, lastPrestigeResetT: 0 },
        model: {
          ...base.model,
          income: (ctx, s) => ({ unit: ctx.unit, amount: s.t < 540 ? 1 : 0 }),
          actions: () => [{
            id: "paid-reset", kind: "prestige",
            canApply: (_ctx, s) => s.t >= 600,
            cost: (ctx) => ({ unit: ctx.unit, amount: cost }),
            apply: () => { throw new Error("preview applied a reset"); },
          }],
        },
      },
      scan: { fromSec: 540, toSec: 601, stepSec: 61 },
      horizonSec: 3600, cycles: 10, objective: "netWorthPerHour",
    }).best.intervalSec;
    expect(scan(540, 600)).toBe(601);
    expect(scan(540, 1000)).toBe(540);
    expect(scan(541, 0)).toBe(540);
    expect(scan(-1, 0)).toBe(540);
  });

  it.each([false, true])("ranks an action-only reset with no point signal (commit %s)", (commit) => {
    const base = makeScenario();
    const action = {
      id: "reset",
      kind: "prestige" as const,
      canApply: (_ctx: unknown, s: typeof base.initial) => s.t >= 600 && s.prestige.multiplier === 1,
      cost: () => null,
      apply: (_ctx: unknown, s: typeof base.initial) => ({ ...s, prestige: { ...s.prestige, multiplier: 2 } }),
    };
    const scenario: typeof base = {
      ...base,
      model: {
        ...base.model,
        income: (ctx, s) => ({ unit: ctx.unit, amount: s.t < 540 ? 100 : 10 }),
        actions: () => [action],
      },
      run: {
        ...base.run,
        observation: { enabled: false },
        observer: { onStep: () => { throw new Error("disabled observer called"); } },
      },
      strategy: commit ? {
        id: "reset-once",
        decide: (ctx, _model, s) => action.canApply(ctx, s) ? [{ action }] : [],
      } : undefined,
    };
    const out = analyzePrestigeCycle({
      scenario, scan: { fromSec: 540, toSec: 601, stepSec: 61 },
      horizonSec: 3600, cycles: 10, objective: "netWorthPerHour",
    });
    expect(out.best.intervalSec).toBe(601);
    expect(out.best.pointsPerHour).toBe("0");
    expect(out.diagnostic.code).toBe("OK");
    expect(out.warnings).toEqual(legacyPrestigeCycleWarnings);
  });

  it("emits NO_PRESTIGE_MODEL diagnostic and warning when model has no prestige support", () => {
    const base = makeScenario();
    const out = analyzePrestigeCycle({
      scenario: base,
      scan: { fromSec: 300, toSec: 600, stepSec: 300 },
      horizonSec: 1200,
      cycles: 5,
      objective: "netWorthPerHour",
    });
    expect(out.diagnostic.code).toBe("NO_PRESTIGE_MODEL");
    expect(out.diagnostic.hasPrestigeSupport).toBe(false);
    expect(out.diagnostic.resettingIntervals).toBe(0);
    expect(out.diagnostic.totalIntervals).toBe(2);
    expect(out.warnings).toEqual(legacyPrestigeCycleWarnings);
    expect(out.diagnostic.message).toContain("neither a prestige spec");
  });

  it("emits NO_RESET_IN_SCAN diagnostic and warning when prestige model unlocks no reset in scan range", () => {
    const base = makeScenario();
    const scenario: typeof base = {
      ...base,
      model: {
        ...base.model,
        actions: () => [
          {
            id: "prestige.reset",
            kind: "prestige",
            canApply: (_ctx, s) => s.t >= 3600,
            cost: () => null,
            apply: (_ctx, s) => s,
          },
        ],
        prestige: {
          pointsFrom: (ctx) => ctx.E.from(1),
          multiplierFrom: (ctx) => ctx.E.from(1),
          resetState: (_ctx, s) => s,
        },
      },
    };
    const out = analyzePrestigeCycle({
      scenario,
      scan: { fromSec: 300, toSec: 600, stepSec: 300 },
      horizonSec: 1200,
      cycles: 5,
      objective: "pointsPerHour",
    });
    expect(out.diagnostic.code).toBe("NO_RESET_IN_SCAN");
    expect(out.diagnostic.hasPrestigeSupport).toBe(true);
    expect(out.diagnostic.resettingIntervals).toBe(0);
    expect(out.warnings).toEqual(legacyPrestigeCycleWarnings);
    expect(out.diagnostic.message).toContain("No scanned interval");
  });
});

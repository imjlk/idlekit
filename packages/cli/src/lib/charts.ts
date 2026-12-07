import {
  buildProgressionChartData,
  chartTraceEverySteps,
  createChartData,
  DEFAULT_CHART_MAX_POINTS,
  renderChartSvg,
  resolveChartMaxPoints,
  MAX_CHART_MAX_POINTS,
  MIN_CHART_MAX_POINTS,
  type ChartDataV1,
  type Engine,
  type ProgressionChartData,
  type ProgressionSample,
  type SimState,
} from "@idlekit/core";
import { resolve } from "path";
import { z } from "zod";
import { usageError } from "../errors";
import { sameFile } from "../io/fileTargets";
import { assertOutputNotInput } from "../io/writeOutput";
import { option } from "../runtime/command";
import { writeTextFile } from "../runtime/bun";

/** Chart flags shared by simulate, experience, compare, and experiment. */
export function chartOptions() {
  return {
    "chart-out": option(z.string().optional(), {
      description: "Write a dependency-free SVG chart to path (progression, A/B KPI, or sensitivity heatmap)",
    }),
    "chart-data-out": option(z.string().optional(), {
      description: "Write the chart data JSON (idlekit.chart-data.v1) to path",
    }),
    "chart-max-points": option(z.coerce.number().optional(), {
      description: `Points kept per chart series after LTTB downsampling (${MIN_CHART_MAX_POINTS}-${MAX_CHART_MAX_POINTS}, default ${DEFAULT_CHART_MAX_POINTS})`,
    }),
  };
}

export type ChartFlags = Readonly<{
  "chart-out"?: string;
  "chart-data-out"?: string;
  "chart-max-points"?: number;
}>;

/** Flags that only choose chart artifacts. Replay omits them: they do not change the result. */
export const CHART_FLAGS = ["chart-out", "chart-data-out", "chart-max-points"] as const;

export function chartRequested(flags: ChartFlags): boolean {
  return Boolean(flags["chart-out"] || flags["chart-data-out"]);
}

/**
 * The point budget, checked before any run starts so a bad flag fails fast, with or without a chart output.
 * Returns `undefined` when no chart is requested.
 */
export function chartMaxPoints(flags: ChartFlags): number | undefined {
  let maxPoints: number;
  try {
    maxPoints = resolveChartMaxPoints(flags["chart-max-points"]);
  } catch (error) {
    throw usageError(`--chart-max-points: ${error instanceof Error ? error.message : String(error)}`);
  }
  return chartRequested(flags) ? maxPoints : undefined;
}

/** Candidate states kept per plotted point before LTTB, as `chartTraceEverySteps` oversamples. */
const CHART_TRACE_OVERSAMPLE = 4;

type TracedRun<S> = Readonly<{ start: S; end: S; trace?: readonly S[] }>;

export type ChartTracePlan<S> = Readonly<{
  /** Run fields to override: a runner trace, or an `until` that samples states when the step count is unknown. */
  run: Readonly<{ trace?: Readonly<{ everySteps: number; keepActionsLog: false }>; until?: (state: S) => boolean }>;
  /** Runner trace interval in steps, or `null` when the sampler thinned the states adaptively. */
  everySteps: number | null;
  /** The sampled states of the finished run, start and end included. The sampler saw that run's own states. */
  states<T extends S>(run: TracedRun<T>): readonly T[];
}>;

/**
 * Bounded state sampling for a charted run. With a known step count (a duration, or `maxSteps`), the runner
 * traces at an interval that keeps about four candidate states per plotted point. An until-only run has no
 * step count, so the `until` check samples each state it sees into a buffer that halves itself and doubles
 * its stride whenever it reaches twice the budget. Memory stays bounded either way. The trace and the
 * sampler only record states; they do not change what the run computes.
 */
export function chartTrace<S extends Readonly<{ t: number }>>(args: Readonly<{
  durationSec: number | undefined;
  maxSteps?: number;
  stepSec: number;
  maxPoints: number;
  until?: (state: S) => boolean;
}>): ChartTracePlan<S> {
  const totalSteps = args.durationSec !== undefined && args.stepSec > 0
    ? Math.ceil(args.durationSec / args.stepSec)
    : args.maxSteps;
  const until = args.until;
  if (totalSteps !== undefined || !until) {
    const everySteps = chartTraceEverySteps({ totalSteps, maxPoints: args.maxPoints, oversample: CHART_TRACE_OVERSAMPLE });
    return {
      run: { trace: { everySteps, keepActionsLog: false } },
      everySteps,
      states: <T extends S>(run: TracedRun<T>) => run.trace ?? [run.start, run.end],
    };
  }
  const sampler = createThinningSampler<S>(args.maxPoints * CHART_TRACE_OVERSAMPLE);
  return {
    run: {
      until: (state) => {
        sampler.offer(state);
        return until(state);
      },
    },
    everySteps: null,
    states: <T extends S>(run: TracedRun<T>) => sampler.states(run.start, run.end) as T[],
  };
}

/**
 * The run settings for a charted run. The chart replaces any report trace (`outputs.report.includeTrace`): a
 * known step count gets the chart's own interval, and an until-only run gets none, because its `until` sampler
 * already buffers a bounded set of states. Charted commands do not print the report trace.
 */
export function chartedRun<R extends Readonly<{ trace?: unknown }>, S>(
  run: R,
  plan: ChartTracePlan<S>,
): Omit<R, "trace" | keyof ChartTracePlan<S>["run"]> & ChartTracePlan<S>["run"] {
  return { ...run, trace: undefined, ...plan.run };
}

/**
 * Keeps every `stride`-th offered state in time order. When the buffer reaches twice `budget`, it drops every
 * other kept state and doubles the stride, so it holds at most `2 * budget` states for any run length.
 */
export function createThinningSampler<S extends Readonly<{ t: number }>>(budget: number): Readonly<{
  offer(state: S): void;
  states(start: S, end: S): S[];
}> {
  const limit = Math.max(2, Math.floor(budget)) * 2;
  let kept: S[] = [];
  let stride = 1;
  let offered = 0;
  let lastT = Number.NEGATIVE_INFINITY;
  return {
    offer(state) {
      // The runner can check the same state again; only a later time is a new sample.
      if (!(state.t > lastT)) return;
      lastT = state.t;
      if (offered++ % stride !== 0) return;
      kept.push(state);
      if (kept.length >= limit) {
        kept = kept.filter((_, index) => index % 2 === 0);
        stride *= 2;
      }
    },
    states(start, end) {
      const first = kept[0];
      const out = first !== undefined && first.t <= start.t ? [...kept] : [start, ...kept];
      if (out.at(-1)!.t < end.t) out.push(end);
      return out;
    },
  };
}

type Amount<N> = Readonly<{ amount: N }>;

/** Read money and (when the model values holdings) net worth from each state, as text plus log10. */
export function progressionSamples<N, U extends string, Vars>(args: Readonly<{
  E: Engine<N>;
  states: readonly SimState<N, U, Vars>[];
  netWorth?: (state: SimState<N, U, Vars>) => Amount<N>;
}>): ProgressionSample[] {
  const read = (amount: N) => ({ text: args.E.toString(amount), log10: args.E.absLog10(amount) });
  return args.states.map((state) => ({
    t: state.t,
    money: read(state.wallet.money.amount),
    ...(args.netWorth ? { netWorth: read(args.netWorth(state).amount) } : {}),
  }));
}

export function progressionChart<N, U extends string, Vars>(args: Readonly<{
  E: Engine<N>;
  states: readonly SimState<N, U, Vars>[];
  startT: number;
  unit: string;
  primarySeries: "money" | "netWorth";
  netWorth?: (state: SimState<N, U, Vars>) => Amount<N>;
  milestones?: readonly Readonly<{ key: string; t: number; source: string }>[];
  droppedMilestones?: number;
  maxPoints: number;
  traceEverySteps?: number | null;
}>): ProgressionChartData {
  return buildProgressionChartData({
    samples: progressionSamples({ E: args.E, states: args.states, netWorth: args.netWorth }),
    startT: args.startT,
    unit: args.unit,
    primarySeries: args.primarySeries,
    milestones: args.milestones,
    droppedMilestones: args.droppedMilestones,
    maxPoints: args.maxPoints,
    traceEverySteps: args.traceEverySteps,
  });
}

/** Serialize chart data as stable JSON (two-space indent, trailing newline). */
export function chartDataJson(data: ChartDataV1): string {
  return `${JSON.stringify(data, null, 2)}\n`;
}

/** Other output flags a chart path must not share, so a chart never overwrites the result or an artifact. */
const OTHER_OUTPUT_FLAGS = ["out", "artifact-out", "state-out"] as const;

type ChartTargetFlags = ChartFlags & Readonly<Partial<Record<(typeof OTHER_OUTPUT_FLAGS)[number], string>>>;

/**
 * Check the chart paths against each other, the other outputs, and the command's inputs. Commands that write
 * another file before the chart (such as `--state-out`) call this first, so a rejected chart path writes nothing.
 */
export async function checkChartTargets(flags: ChartTargetFlags): Promise<Readonly<{ svgPath?: string; dataPath?: string }>> {
  const svgPath = flags["chart-out"] ? resolve(process.cwd(), flags["chart-out"]) : undefined;
  const dataPath = flags["chart-data-out"] ? resolve(process.cwd(), flags["chart-data-out"]) : undefined;
  // Same file includes a symlink, a hard link, or a symlinked parent directory, not only equal text.
  if (svgPath && dataPath && sameFile(svgPath, dataPath)) {
    throw usageError("--chart-out and --chart-data-out must name different files");
  }
  for (const name of OTHER_OUTPUT_FLAGS) {
    const other = flags[name];
    if (!other) continue;
    const otherPath = resolve(process.cwd(), other);
    if ((svgPath && sameFile(otherPath, svgPath)) || (dataPath && sameFile(otherPath, dataPath))) {
      throw usageError(`chart output paths must differ from --${name}`);
    }
  }
  for (const path of [svgPath, dataPath]) if (path) await assertOutputNotInput(path);
  return { ...(svgPath ? { svgPath } : {}), ...(dataPath ? { dataPath } : {}) };
}

/** Write the requested chart artifacts. Each path is checked against the other outputs and the command's inputs first. */
export async function writeChartArtifacts(
  flags: ChartTargetFlags,
  data: ChartDataV1,
): Promise<Readonly<{ svg?: string; data?: string }>> {
  const { svgPath, dataPath } = await checkChartTargets(flags);
  if (svgPath) await writeTextFile(svgPath, renderChartSvg(data));
  if (dataPath) await writeTextFile(dataPath, chartDataJson(data));
  return { ...(svgPath ? { svg: svgPath } : {}), ...(dataPath ? { data: dataPath } : {}) };
}

export { createChartData };

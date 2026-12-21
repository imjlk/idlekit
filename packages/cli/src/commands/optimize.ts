import { defineCommand, option } from "../runtime/command";
import { resolve } from "path";
import {
  DesignSpaceRejected,
  searchParameters,
  toBalanceCheckError,
  validateScenarioV1,
  type BalanceCheckDocumentV1,
  type BalanceCheckReportV1,
  type ParameterSearchResultV1,
  type ScenarioV1,
} from "@idlekit/core";
import { z } from "zod";
import { loadRegistriesFromFlags, pluginOptions } from "./_shared/plugin";
import { cliError, scenarioInvalidError, usageError } from "../errors";
import { buildOutputMeta, hashContent } from "../io/outputMeta";
import { readScenarioFile } from "../io/readScenario";
import { assertOutputNotInput, resolveScenarioOutputs, writeOutput } from "../io/writeOutput";
import { readTextFile, writeTextFile } from "../runtime/bun";
import { resolveEffectiveEngine } from "../lib/runConfiguration";
import { CLI_VERSION } from "../cliMeta";
import { buildEngineParams } from "../integration/engineParams";
import { DEFAULT_TS_CONST_NAME, emitEngineFile } from "../integration/emitters";
import { evaluateScenarioLiveBalanceChecks, loadBalanceCheckRequest } from "../lib/liveBalanceChecks";
import {
  assertDesignParameterPaths,
  createDesignEvaluator,
  designParameters,
  formatNumber,
  objectiveKeys,
  patchScenario,
  readDesignStudySpec,
  type DesignEvaluation,
  type DesignStudySpec,
} from "../lib/designStudy";

export type OptimizeOutput = Readonly<{
  kind: "parameter-optimization";
  spec: DesignStudySpec;
  search: ParameterSearchResultV1;
  baseline: DesignEvaluation;
  best: (DesignEvaluation & Readonly<{ values: Readonly<Record<string, number>> }>) | null;
  /** Score improvement of the best candidate over the scenario as written (positive is better). */
  improvement: number | null;
  failedCandidates: number;
  firstError: string | null;
  hints: readonly string[];
  balanceChecks?: BalanceCheckDocumentV1;
  artifacts?: Readonly<{
    scenarioPath?: string;
    tsExportPath?: string;
  }>;
}>;

export function optimizeHints(output: Omit<OptimizeOutput, "hints">): string[] {
  const hints: string[] = [];
  if (!output.best) return ["No candidate produced a score; check failed candidates and the parameter ranges."];
  const keys = objectiveKeys(output.spec);
  if (output.improvement !== null) {
    hints.push(
      output.improvement > 0
        ? `The best candidate improves the score by ${formatNumber(output.improvement)} over the scenario as written.`
        : "No candidate beat the scenario as written; it is already near the best of this search.",
    );
  }
  for (const parameter of output.spec.parameters) {
    const value = output.best.values[parameter.path];
    if (value === undefined) continue;
    const span = parameter.max - parameter.min;
    if (value <= parameter.min + span * 0.02 || value >= parameter.max - span * 0.02) {
      hints.push(`\`${parameter.path}\` landed at the edge of its range (${formatNumber(value)}); widen the range and search again.`);
    }
  }
  for (const key of keys) {
    const before = output.baseline.metrics[key];
    const after = output.best.metrics[key];
    if (before !== undefined && after !== undefined) hints.push(`\`${key}\`: ${formatNumber(before)} -> ${formatNumber(after)}.`);
  }
  if (output.best.censoredDraws > 0) hints.push(`The best candidate still misses a milestone in ${output.best.censoredDraws} draw(s).`);
  if (output.search.stoppedBy === "time-limit") {
    hints.push("The search stopped on the time limit, so a rerun can differ; rerun with only --max-runs for a reproducible result.");
  }
  return hints;
}

export function renderOptimizeMarkdown(scenarioPath: string, output: OptimizeOutput): string {
  const keys = objectiveKeys(output.spec);
  const lines = [
    "# Parameter Optimization",
    "",
    `- Scenario: \`${scenarioPath}\``,
    `- Method: ${output.search.method}${output.search.gridLevels ? ` (${output.search.gridLevels} levels per parameter)` : ""}${output.search.generations !== null ? ` (${output.search.generations} generations)` : ""}`,
    `- Seed: ${output.search.seed}`,
    `- Runs: ${output.search.runs} of ${output.search.budget.maxRuns}${output.search.budget.timeLimitMs !== null ? `, time limit ${output.search.budget.timeLimitMs / 1000}s` : ""} (stopped by ${output.search.stoppedBy})`,
    `- Failed candidates: ${output.failedCandidates}${output.firstError ? ` (first: ${output.firstError})` : ""}`,
    `- Objectives: ${output.spec.objectives.map((objective, index) => `\`${keys[index]}\` x${objective.weight}`).join(", ")}`,
    "",
    "## Best candidate",
    "",
    ...(output.best
      ? [
          `- Score: ${formatNumber(output.best.score)} (scenario as written: ${formatNumber(output.baseline.score)})`,
          ...output.spec.parameters.map((parameter) => `- \`${parameter.path}\`: ${formatNumber(output.best!.values[parameter.path], 6)}`),
        ]
      : ["- none"]),
    "",
    "## Top candidates",
    "",
    `| Run | Score | ${output.spec.parameters.map((parameter) => `\`${parameter.path}\``).join(" | ")} |`,
    `| --- | --- | ${output.spec.parameters.map(() => "---").join(" | ")} |`,
    ...output.search.top.map(
      (row) =>
        `| ${row.runIndex} | ${formatNumber(row.score)} | ${output.spec.parameters.map((parameter) => formatNumber(row.values[parameter.path], 6)).join(" | ")} |`,
    ),
    "",
    "## Decision hints",
    "",
    ...output.hints.map((hint) => `- ${hint}`),
  ];
  return `${lines.join("\n")}\n`;
}

export default defineCommand({
  name: "optimize",
  description: "Search scenario parameters for milestone time, session pacing, net worth, or LTV objectives",
  options: {
    ...pluginOptions(),
    spec: option(z.string().min(1), { description: "Design study spec (JSON or YAML)" }),
    method: option(z.enum(["grid", "random", "ga"]).default("ga"), { description: "Search method" }),
    "max-runs": option(z.coerce.number().int().positive().max(10000).default(60), { description: "Candidate budget" }),
    "time-limit": option(z.coerce.number().positive().optional(), {
      description: "Wall-time limit in seconds, checked between candidates (recorded; not reproducible)",
    }),
    population: option(z.coerce.number().int().optional(), { description: "GA population size" }),
    top: option(z.coerce.number().int().positive().max(50).default(5), { description: "Candidates to report" }),
    seed: option(z.coerce.number().int().default(1), { description: "Search seed (also the simulation seed)" }),
    engine: option(z.string().min(1).optional(), {
      description: "Execution engine. Default number. scenario.engine is metadata. breakInfinity is explicit. breakEternity is unsupported.",
    }),
    "write-best": option(z.string().optional(), { description: "Write the scenario patched with the best values to this path" }),
    "out-scenario": option(z.string().optional(), {
      description: "Write the validated scenario patched with the best values to this path",
    }),
    checks: option(z.string().optional(), {
      description: "Optional balance checks file (supports live method=metric binding) evaluated on the winning scenario",
    }),
    "fail-on": option(z.string().default("error"), {
      description: "Balance verdicts that fail the process when --checks is set: error, warn, inconclusive, unsupported.",
    }),
    "export-ts": option(z.string().optional(), {
      description: "Optional path to emit a strict TypeScript engine module for the winning scenario",
    }),
    tables: option(z.string().optional(), {
      description: "Optional custom design tables JSON file to bundle with --export-ts",
    }),
    "ts-name": option(z.string().min(1).default(DEFAULT_TS_CONST_NAME), {
      description: `Exported TypeScript constant name for --export-ts (default: ${DEFAULT_TS_CONST_NAME})`,
    }),
    out: option(z.string().optional(), { description: "Output path" }),
    format: option(z.enum(["json", "md"]).default("json"), { description: "Output format" }),
  },
  async handler({ flags, positional }) {
    const scenarioPath = positional[0];
    if (!scenarioPath) {
      throw usageError("Usage: idk optimize <scenario> --spec <design.json> [--method grid|random|ga] [--max-runs n] [--time-limit sec] [--engine id]");
    }
    const input = await readScenarioFile(scenarioPath);
    const loaded = await loadRegistriesFromFlags(flags);
    const valid = validateScenarioV1(input, loaded.modelRegistry, loaded.strategyRegistry);
    if (!valid.ok || !valid.scenario) throw scenarioInvalidError(valid.issues);
    const spec = await readDesignStudySpec(flags.spec);
    assertDesignParameterPaths(valid.scenario, spec);
    if (flags["write-best"] && flags["out-scenario"]) {
      throw usageError("Pass either --out-scenario or --write-best, not both");
    }
    const scenarioTargetFlag = flags["out-scenario"] ?? flags["write-best"];
    const balanceSpec = flags.checks ? await loadBalanceCheckRequest(flags.checks, flags["fail-on"]) : null;
    let tables: unknown;
    if (flags.tables) {
      const tablesAbs = resolve(process.cwd(), flags.tables);
      const rawTables = await readTextFile(tablesAbs).catch((error) => {
        throw cliError("CLI_USAGE", `Failed to read --tables file ${tablesAbs}: ${error instanceof Error ? error.message : String(error)}`);
      });
      try {
        tables = JSON.parse(rawTables);
      } catch (error) {
        throw cliError("CLI_USAGE", `Invalid JSON in --tables file ${tablesAbs}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const protectedInputs = [scenarioPath, flags.spec, ...(flags.checks ? [flags.checks] : []), ...(flags.tables ? [flags.tables] : [])];
    const { scenarioOut: writeBest, reportOut } = await resolveScenarioOutputs(
      scenarioTargetFlag, flags.out, protectedInputs,
    );
    const tsExportAbs = flags["export-ts"]
      ? await assertOutputNotInput(flags["export-ts"], { protectedInputs })
      : undefined;
    const engine = resolveEffectiveEngine({ requested: flags.engine });
    const evaluate = createDesignEvaluator({
      scenario: valid.scenario,
      spec,
      modelRegistry: loaded.modelRegistry,
      strategyRegistry: loaded.strategyRegistry,
      seed: flags.seed,
      engine: engine.engine,
    });
    // The scenario as written; an omitted parameter reads its model default when the scenario compiles.
    const baseline: DesignEvaluation = evaluate({});
    const evaluations = new Map<number, DesignEvaluation>();
    let search: ParameterSearchResultV1;
    try {
      search = searchParameters({
        parameters: designParameters(spec),
        method: flags.method,
        seed: flags.seed,
        maxRuns: flags["max-runs"],
        timeLimitMs: flags["time-limit"] === undefined ? undefined : flags["time-limit"] * 1000,
        population: flags.population,
        topK: flags.top,
        evaluate: (values, runIndex) => {
          const result = evaluate(values);
          evaluations.set(runIndex, result);
          return result.score;
        },
      });
    } catch (error) {
      if (error instanceof DesignSpaceRejected) throw usageError(error.message);
      throw error;
    }
    const bestEval = search.best ? evaluations.get(search.best.runIndex) : undefined;
    const best = search.best && bestEval ? { ...bestEval, values: search.best.values } : null;
    const failed = [...evaluations.values()].filter((entry) => entry.score === null);
    const partial = {
      kind: "parameter-optimization" as const,
      spec,
      search,
      baseline,
      best,
      improvement: best?.score !== null && best?.score !== undefined && baseline.score !== null ? baseline.score - best.score : null,
      failedCandidates: failed.length,
      firstError: failed.find((entry) => entry.error)?.error ?? null,
    };
    let patchedScenario: ScenarioV1 | undefined;
    if (best) {
      const candidateRaw = patchScenario(input as ScenarioV1, best.values);
      const validatedBest = validateScenarioV1(candidateRaw, loaded.modelRegistry, loaded.strategyRegistry);
      if (!validatedBest.ok || !validatedBest.scenario) {
        throw scenarioInvalidError(validatedBest.issues);
      }
      patchedScenario = validatedBest.scenario;
    }

    const writtenArtifacts: { scenarioPath?: string; tsExportPath?: string } = {};
    if (writeBest && patchedScenario) {
      await writeTextFile(writeBest, `${JSON.stringify(patchedScenario, null, 2)}\n`);
      writtenArtifacts.scenarioPath = writeBest;
    }

    if (tsExportAbs && patchedScenario) {
      const doc = buildEngineParams({
        scenario: patchedScenario,
        registry: loaded.modelRegistry,
        scenarioHash: hashContent(patchedScenario),
        cliVersion: CLI_VERSION,
        levels: 50,
      });
      const tsBody = emitEngineFile({
        doc,
        target: "ts",
        fileFormat: "ts",
        tsConstName: flags["ts-name"],
        tables,
      });
      await writeTextFile(tsExportAbs, tsBody);
      writtenArtifacts.tsExportPath = tsExportAbs;
    }

    let balanceReport: BalanceCheckReportV1 | undefined;
    if (balanceSpec && patchedScenario) {
      balanceReport = evaluateScenarioLiveBalanceChecks({
        scenario: patchedScenario,
        modelRegistry: loaded.modelRegistry,
        strategyRegistry: loaded.strategyRegistry,
        pluginDigest: loaded.pluginDigest,
        engineRequest: flags.engine,
        seed: flags.seed,
        request: balanceSpec.request,
        failOn: balanceSpec.failOn,
      });
    }

    const output: OptimizeOutput = {
      ...partial,
      hints: optimizeHints(partial),
      ...(balanceReport
        ? { balanceChecks: balanceReport.exitCode === 2 ? toBalanceCheckError(balanceReport) : balanceReport }
        : {}),
      ...(Object.keys(writtenArtifacts).length > 0 ? { artifacts: writtenArtifacts } : {}),
    };

    await writeOutput({
      format: flags.format,
      outPath: reportOut,
      data: flags.format === "md" ? renderOptimizeMarkdown(scenarioPath, output) : output,
      meta: buildOutputMeta({ command: "optimize", scenarioPath, scenario: valid.scenario, seed: flags.seed, effectiveEngine: engine.effectiveId }),
    });
    if (balanceReport?.exitCode === 2) {
      process.exitCode = 2;
    }
  },
});

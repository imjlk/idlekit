import { defineCommand, option } from "../runtime/command";
import {
  evaluateBalanceChecks,
  renderBalanceCheckMarkdown,
  runElapsedSec,
  runScenario,
  toBalanceCheckError,
  validateScenarioV1,
  type BalanceCheckReportV1,
} from "@idlekit/core";
import { bindLiveBalanceObservations, loadBalanceCheckRequest } from "../lib/liveBalanceChecks";
import { experienceDecisionHints, renderDecisionHints, type DecisionHints } from "../lib/decisionHints";
import { resolve } from "path";
import { z } from "zod";
import { seedOption } from "./_shared/seed";
import { pluginOptions, type PluginOptionFlags } from "./_shared/plugin";
import { loadRegistriesFromFlags } from "./_shared/plugin";
import { ltvStageInputs, reportLtvAssumptions, runLtvAnalysis } from "./ltv";
import { scenarioInvalidError, usageError } from "../errors";
import { buildOutputMeta, deriveDeterministicRunId } from "../io/outputMeta";
import { assertOutputNotInput, writeOutput } from "../io/writeOutput";
import {
  collectExperienceSnapshot,
  renderExperienceMarkdown,
  resolveExperienceDraws,
  resolveExperienceQuantiles,
  resolveExperienceSeries,
  resolveSessionPatternId,
  resolveSessionPatternSpec,
  summarizeExperienceMonteCarlo,
} from "../lib/experience";
import { prepareResolvedRun, workflowRunHash } from "../lib/runConfiguration";
import { readScenarioFile } from "../io/readScenario";
import { ensureDir, writeTextFile } from "../runtime/bun";

const strategySchema = z.string().min(1).optional();
const sessionPatternSchema = z
  .enum(["always-on", "short-bursts", "twice-daily", "offline-heavy", "weekend-marathon"])
  .optional();

type EvaluateFlags = PluginOptionFlags &
  Readonly<{
    "session-pattern"?: z.infer<typeof sessionPatternSchema>;
    days?: number;
    draws?: number;
    seed?: number;
    strategy?: z.infer<typeof strategySchema>;
    engine?: string;
    "consistent-overrides": boolean;
    fast?: boolean;
    step?: number;
    horizons: string;
    "out-dir"?: string;
    format: "json" | "md";
    checks?: string;
    "fail-on": string;
  }>;

/** The values above come from one seeded session. With draws, the population means follow them. */
function monteCarloLines(monteCarlo: Record<string, any> | undefined): string[] {
  if (!monteCarlo) return [];
  const mean = (summary: { mean?: number | null } | undefined) =>
    typeof summary?.mean === "number" && Number.isFinite(summary.mean) ? String(Number(summary.mean.toPrecision(6))) : "n/a";
  return [
    "- The values above are one seeded session.",
    `- Monte Carlo draws: ${monteCarlo.draws}`,
    `- Visible changes/min mean: ${mean(monteCarlo.visibleChangesPerMinute)}`,
    `- Max no-reward gap sec mean: ${mean(monteCarlo.maxNoRewardGapSec)}`,
    `- First visible completion: ${monteCarlo.firstVisible?.accounting?.completionRate ?? "unavailable"}`,
  ];
}

function renderEvaluateMarkdown(output: Record<string, any>, unitCode: string, hints?: DecisionHints): string {
  const sections = [
    "# Evaluate Report",
    "",
    `- Scenario: ${output.scenario}`,
    `- Run ID: ${output.run.id}`,
    `- Seed: ${output.run.seed}`,
    "",
    "## Simulate",
    "",
    `- End money: ${output.simulate.endMoney}`,
    `- End net worth: ${output.simulate.endNetWorth}`,
    `- Duration sec: ${output.simulate.durationSec}`,
    "",
    "## Experience",
    "",
    `- Intent: ${output.experience.design.intent ?? "n/a"}`,
    `- Session pattern: ${output.experience.design.sessionPattern.id}`,
    `- Visible changes/min: ${output.experience.perceived.visibleChangesPerMinute}`,
    `- Max no-reward gap sec: ${output.experience.perceived.maxNoRewardGapSec}`,
    ...monteCarloLines(output.experience.monteCarlo),
    "",
    "## LTV",
    "",
    `End net worth is an in-game asset value in ${unitCode} and can be an input to a revenue estimate.`,
    "Revenue and LTV/user use configured or default monetization and retention assumptions. To connect game assets to actual sales, state the exchange rate, revenue model, currency, retention and horizon, and calibrate them against telemetry.",
    "",
    `| Horizon | End net worth (${unitCode}) | Modeled LTV/user, net of CPI (model currency) |`,
    "| --- | --- | --- |",
    ...(output.ltv.horizons ?? []).map((point: any) =>
      `| ${point.horizon} | ${point.endNetWorth} | ${point.monetization?.cumulativeLtvPerUser ?? "n/a"} |`),
  ];

  if (hints) {
    sections.push(
      "",
      ...renderDecisionHints(hints, {
        verify: "Confirm a direction with a matched `idk compare` or `idk experiment` run before changing the design.",
      }),
    );
  }

  if (output.files) {
    sections.push("", "## Saved Files", "");
    for (const [key, value] of Object.entries(output.files)) {
      sections.push(`- ${key}: ${value}`);
    }
  }

  if (output.balanceChecks) {
    sections.push("", renderBalanceCheckMarkdown(output.balanceChecks));
  }

  return sections.join("\n");
}

async function loadBalanceCheckSpec(flags: Pick<EvaluateFlags, "checks" | "fail-on">) {
  if (!flags.checks) return null;
  return loadBalanceCheckRequest(flags.checks, flags["fail-on"]);
}

async function emitBalanceChecks(flags: Pick<EvaluateFlags, "format">, report: BalanceCheckReportV1): Promise<void> {
  const document = report.exitCode === 2 ? toBalanceCheckError(report) : report;
  if (flags.format === "md") {
    console.log(renderBalanceCheckMarkdown(document));
    return;
  }
  // The standalone document is exactly idlekit.balance-checks.v1, whose root rejects extra keys,
  // so no `_meta` envelope is attached here.
  await writeOutput({ format: "json", data: document });
}

export default defineCommand({
  name: "evaluate",
  description: "Run validate + simulate + experience + ltv as one workflow",
  options: {
    ...pluginOptions(),
    "session-pattern": option(sessionPatternSchema, {
      description: "Session pattern override for experience",
    }),
    days: option(z.coerce.number().int().positive().optional(), {
      description: "Session-pattern day count for experience",
    }),
    draws: option(z.coerce.number().int().positive().optional(), {
      description: "Monte Carlo draw count for experience",
    }),
    seed: seedOption("Deterministic seed override"),
    strategy: option(strategySchema, {
      description: "Registered strategy id. Builtins remain greedy, planner, and scripted. Unknown ids are rejected.",
    }),
    engine: option(z.string().min(1).optional(), {
      description: "Execution engine. Default number. scenario.engine is metadata. breakInfinity is explicit. breakEternity is unsupported.",
    }),
    "consistent-overrides": option(z.coerce.boolean().default(false), {
      description: "Also apply step and fast to the experience stage. Default keeps those flags on simulate and ltv.",
    }),
    fast: option(z.coerce.boolean().optional(), { description: "Override fast mode for simulate/ltv (omitted: scenario setting)" }),
    step: option(z.coerce.number().positive().optional(), { description: "Override stepSec for simulate/ltv" }),
    horizons: option(z.string().default("30m,2h,24h,7d,30d,90d"), {
      description: "LTV horizons override",
    }),
    "out-dir": option(z.string().optional(), {
      description: "Optional directory to save simulate/experience/ltv/summary outputs",
    }),
    format: option(z.enum(["json", "md"]).default("json"), {
      description: "Summary output format",
    }),
    checks: option(z.string().optional(), {
      description: "Balance check file. When omitted, evaluate keeps the existing workflow.",
    }),
    "fail-on": option(z.string().default("error"), {
      description: "Balance verdicts that fail the process: error, warn, inconclusive, unsupported.",
    }),
  },
  async handler({ flags, positional }) {
    const balanceSpec = await loadBalanceCheckSpec(flags);
    const scenarioPath = positional[0];
    if (!scenarioPath) {
      if (!balanceSpec) throw usageError("Usage: idk evaluate <scenario> [--checks <file>] [--out-dir <path>]");
      const balance = evaluateBalanceChecks({ ...balanceSpec.request, failOn: balanceSpec.failOn });
      await emitBalanceChecks(flags, balance);
      if (balance.exitCode === 2) process.exit(2);
      return;
    }

    const input = await readScenarioFile(scenarioPath);
    const loaded = await loadRegistriesFromFlags(flags);
    const valid = validateScenarioV1(input, loaded.modelRegistry);
    if (!valid.ok || !valid.scenario) {
      throw scenarioInvalidError(valid.issues);
    }
    const scenario = valid.scenario;

    const scenarioAbs = resolve(process.cwd(), scenarioPath);
    const unseeded = prepareResolvedRun({
      scenario: valid.scenario,
      modelRegistry: loaded.modelRegistry,
      strategyRegistry: loaded.strategyRegistry,
      pluginDigest: loaded.pluginDigest,
      engineRequest: flags.engine,
      strategyOverride: flags.strategy,
      stepSec: flags.step,
      fast: flags.fast,
      sessionId: flags["session-pattern"],
      days: flags.days,
      consistentOverrides: flags["consistent-overrides"],
    });
    // Every stage runs on this seed, so the default reads only what every stage applies. Step, fast,
    // session, draws, and horizons stay in the stage digests and do not move another stage's seed.
    const seed =
      flags.seed ??
      unseeded.defaultSeed(
        // The seed input of a run without flags.
        { command: "evaluate", scenario: valid.scenario, options: { strategy: undefined } },
        [{ stage: "simulate" }, { stage: "experience" }, { stage: "ltv" }],
      );
    const prepared = unseeded.withSeed(seed);
    const E = prepared.engine.engine as typeof prepared.definition.ctx.E;
    const simulateOpened = prepared.open("simulate", `evaluate:simulate:${seed}`, {
      durationSec: prepared.definition.run.durationSec,
      offlineSeconds: 0,
      resumeHash: null,
      eventLogEnabled: null,
      eventLogMax: null,
    });
    const simulateScenario = simulateOpened.scenario;
    const simulateRun = runScenario(simulateScenario);
    const simulateNetWorth =
      simulateScenario.model.netWorth?.(simulateScenario.ctx, simulateRun.end) ?? simulateRun.end.wallet.money;
    const simulateRunId = deriveDeterministicRunId({
      command: "simulate",
      seed,
      scope: { effectiveRunHash: simulateOpened.hash },
    });
    const simulate = {
      run: {
        id: simulateRunId,
        seed,
      },
      scenario: scenarioAbs,
      startT: simulateRun.start.t,
      endT: simulateRun.end.t,
      durationSec: runElapsedSec(simulateRun),
      endMoney: E.toString(simulateRun.end.wallet.money.amount),
      endNetWorth: E.toString(simulateNetWorth.amount),
      stats: simulateRun.stats,
      uxFlags: simulateRun.uxFlags,
      eventLog: simulateRun.eventLog,
    };

    const experienceInputs = { draws: resolveExperienceDraws(prepared.definition, flags.draws) };
    const experienceOpened = prepared.open("experience", `evaluate:experience:${seed}`, experienceInputs);
    const experienceScenario = experienceOpened.scenario;
    const sessionPattern = resolveSessionPatternSpec({
      scenario: experienceScenario,
      sessionPatternId: resolveSessionPatternId(flags["session-pattern"]),
      days: flags.days,
    });
    const draws = resolveExperienceDraws(experienceScenario, flags.draws);
    const series = resolveExperienceSeries(experienceScenario);
    const quantiles = resolveExperienceQuantiles(experienceScenario);
    const { session, snapshot } = collectExperienceSnapshot({
      scenario: experienceScenario,
      sessionPattern,
      seed,
      series,
    });
    // The deterministic session advanced experienceScenario's model and strategy. Monte Carlo opens
    // its own stage and builds a new model and strategy for every draw from the registries.
    const monteCarloStage =
      draws > 1 ? prepared.open("experience", `evaluate:experience:${seed}:monte-carlo`, experienceInputs) : undefined;
    const monteCarlo = monteCarloStage
      ? summarizeExperienceMonteCarlo({
          scenario: monteCarloStage.scenario,
          registries: monteCarloStage.isolation.registries,
          isolation: monteCarloStage.isolation.options,
          sessionPattern,
          draws,
          seed,
          quantiles,
          series,
        })
      : undefined;
    const mode = draws > 1 ? ("monte-carlo" as const) : ("deterministic" as const);
    const experience = {
      mode,
      design: {
        intent: valid.scenario.design?.intent,
        sessionPattern,
        series,
        draws,
        quantiles,
      },
      end: {
        t: session.end.t,
        money: snapshot.endMoney,
        netWorth: snapshot.endNetWorth,
        prestige: {
          count: session.end.prestige.count,
          points: experienceScenario.ctx.E.toString(session.end.prestige.points),
          multiplier: experienceScenario.ctx.E.toString(session.end.prestige.multiplier),
        },
      },
      session: snapshot.session,
      growth: snapshot.growth,
      milestones: snapshot.milestones,
      perceived: snapshot.perceived,
      monteCarlo,
    };
    const experienceRunId = deriveDeterministicRunId({
      command: "experience",
      seed,
      scope: { effectiveRunHash: experienceOpened.hash },
    });

    const ltvOpened = prepared.open("ltv", `evaluate:ltv:${seed}`, ltvStageInputs(valid.scenario, flags.horizons), {
      valuePerWorth: null,
    });
    const ltv = {
      scenario: scenarioAbs,
      ...runLtvAnalysis({
        scenario: valid.scenario,
        effectiveRunHash: ltvOpened.hash,
        compiled: ltvOpened.scenario,
        strategy: ltvOpened.scenario.strategy,
        horizonsRaw: flags.horizons,
        step: ltvOpened.plan.stage.applies.step ? flags.step : undefined,
        fast: ltvOpened.plan.stage.applies.fast ? flags.fast : undefined,
        seed,
      }),
    };

    const runId = simulate.run.id;
    const stageScope = {
      simulate: simulateOpened.plan.stage.applies,
      experience: experienceOpened.plan.stage.applies,
      ltv: ltvOpened.plan.stage.applies,
    };
    const simulateMeta = buildOutputMeta({
      command: "simulate",
      runId: simulate.run.id,
      scenarioPath: scenarioAbs,
      scenario: valid.scenario,
      seed,
      pluginDigest: loaded.pluginDigest,
      effectiveRunHash: simulateOpened.hash,
      effectiveEngine: prepared.engine.effectiveId,
      stageScope: { simulate: stageScope.simulate },
    });
    const experienceMeta = buildOutputMeta({
      command: "experience",
      runId: experienceRunId,
      scenarioPath: scenarioAbs,
      scenario: valid.scenario,
      seed,
      pluginDigest: loaded.pluginDigest,
      effectiveRunHash: experienceOpened.hash,
      effectiveEngine: prepared.engine.effectiveId,
      stageScope: { experience: stageScope.experience },
    });
    const ltvMeta = buildOutputMeta({
      command: "ltv",
      runId: ltv.run.id,
      scenarioPath: scenarioAbs,
      scenario: valid.scenario,
      seed,
      pluginDigest: loaded.pluginDigest,
      effectiveRunHash: ltvOpened.hash,
      effectiveEngine: prepared.engine.effectiveId,
      stageScope: { ltv: stageScope.ltv },
    });
    const evaluateMeta = buildOutputMeta({
      command: "evaluate",
      scenarioPath: scenarioAbs,
      scenario: valid.scenario,
      seed,
      runId,
      pluginDigest: loaded.pluginDigest,
      effectiveRunHash: workflowRunHash({
        simulate: simulateOpened.hash,
        experience: experienceOpened.hash,
        ltv: ltvOpened.hash,
      }),
      effectiveEngine: prepared.engine.effectiveId,
      stageScope,
    });

    const files: Record<string, string> = {
      simulate: resolve(process.cwd(), flags["out-dir"] ?? ".", "simulate.json"),
      experience: resolve(process.cwd(), flags["out-dir"] ?? ".", "experience.json"),
      ltv: resolve(process.cwd(), flags["out-dir"] ?? ".", "ltv.json"),
    };

    const liveSources = {
      simulate: {
        ...simulate,
        prestige: {
          count: simulateRun.end.prestige.count,
          points: E.toString(simulateRun.end.prestige.points),
          multiplier: E.toString(simulateRun.end.prestige.multiplier),
        },
        endState: {
          t: simulateRun.end.t,
          wallet: { money: E.toString(simulateRun.end.wallet.money.amount) },
          prestige: {
            count: simulateRun.end.prestige.count,
            points: E.toString(simulateRun.end.prestige.points),
            multiplier: E.toString(simulateRun.end.prestige.multiplier),
          },
          vars: simulateRun.end.vars,
        },
      },
      experience,
      ltv,
    };
    const balance: BalanceCheckReportV1 | null = balanceSpec
      ? evaluateBalanceChecks({
          ...bindLiveBalanceObservations(balanceSpec.request, liveSources, {
            scenarioVersion: valid.scenario.meta?.id,
            engineId: prepared.engine.effectiveId,
            seed: String(seed),
          }),
          failOn: balanceSpec.failOn,
        })
      : null;

    // A blocking balance gate makes the workflow unsuccessful, matching the exit code 2 below.
    const output = {
      ok: balance?.exitCode !== 2,
      scenario: scenarioAbs,
      run: {
        id: runId,
        seed,
      },
      simulate: {
        endMoney: simulate.endMoney,
        endNetWorth: simulate.endNetWorth,
        durationSec: simulate.durationSec,
        stats: simulate.stats,
      },
      experience: {
        design: experience.design,
        session: experience.session,
        growth: experience.growth,
        milestones: experience.milestones,
        perceived: experience.perceived,
        monteCarlo: experience.monteCarlo,
      },
      ltv: {
        summary: ltv.summary,
        horizons: ltv.horizons,
      },
      files: flags["out-dir"] ? files : undefined,
      ...(balance
        ? { balanceChecks: balance.exitCode === 2 ? toBalanceCheckError(balance) : balance }
        : {}),
    };

    const hints = experienceDecisionHints({
      intent: experience.design.intent,
      perceived: snapshot.perceived,
      growth: snapshot.growth,
      milestones: snapshot.milestones,
      session: snapshot.session,
      endNetWorthLog10: snapshot.endNetWorthLog10,
      monteCarlo,
      uxFlags: simulate.uxFlags,
      // A monetization block can still leave value-bearing inputs on their built-in defaults.
      monetizationConfigured: reportLtvAssumptions(valid.scenario).defaulted.length === 0,
    });

    if (flags["out-dir"]) {
      const outDir = resolve(process.cwd(), flags["out-dir"]);
      await ensureDir(outDir);
      files.simulate = resolve(outDir, "simulate.json");
      files.experience = resolve(outDir, "experience.json");
      files.ltv = resolve(outDir, "ltv.json");
      const summaryPath = resolve(process.cwd(), flags["out-dir"], flags.format === "md" ? "summary.md" : "summary.json");
      files.summary = summaryPath;
      // Check every target before the first write, so a refused path leaves the directory as it was.
      for (const path of [files.simulate, files.experience, files.ltv, summaryPath]) await assertOutputNotInput(path);
      await writeTextFile(files.simulate, `${JSON.stringify({ ...simulate, _meta: simulateMeta }, null, 2)}\n`);
      await writeTextFile(files.experience, `${JSON.stringify({ ...experience, _meta: experienceMeta }, null, 2)}\n`);
      await writeTextFile(files.ltv, `${JSON.stringify({ ...ltv, _meta: ltvMeta }, null, 2)}\n`);
      await writeTextFile(
        summaryPath,
        flags.format === "md"
          ? `${renderEvaluateMarkdown(output, scenario.unit.code, hints)}\n`
          : `${JSON.stringify({ ...output, _meta: evaluateMeta }, null, 2)}\n`,
      );
    }

    await writeOutput({
      format: flags.format,
      data: flags.format === "md" ? renderEvaluateMarkdown(output, scenario.unit.code, hints) : output,
      meta: evaluateMeta,
    });
    if (balance?.exitCode === 2) process.exit(2);
  },
});

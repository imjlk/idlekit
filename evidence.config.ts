import { evidence, type ITtscEvidenceGraphConfig } from "@ttsc/evidence";
import type { ITtscLintConfig } from "@ttsc/lint";

/**
 * Project helper for the evidence graph. `@ttsc/lint` does not load this file
 * on its own. `lint.config.ts` imports it.
 *
 * Production and test claims are separate so a test citation cannot satisfy
 * the implementation obligation. The third claim makes executed tests cite
 * the implementation symbols they run, which is what expires review when
 * that implementation changes. `requireReview` watches the cited target,
 * not every edit in the repository.
 */
export const productionFiles = [
  "packages/core/src/scenario/concreteValidator.ts",
  "packages/core/src/scenario/typiaTransformMissing.ts",
  "packages/core/src/scenario/standardSchema.ts",
  "packages/core/src/scenario/scenarioContract.ts",
  "packages/core/src/sim/analysis/contracts.ts",
  "packages/core/src/sim/analysis/eta.ts",
  "packages/core/src/sim/analysis/resetCycle.ts",
  "packages/core/src/sim/analysis/growthFit.ts",
  "packages/core/src/sim/analysis/resetOptimization.ts",
  "packages/core/src/sim/analysis/distribution.ts",
  "packages/core/src/sim/analysis/experiment.ts",
  "packages/core/src/sim/analysis/checks.ts",
  "packages/core/src/sim/analysis/judge.ts",
  "packages/core/src/sim/analysis/flow.ts",
  "packages/core/src/sim/advance.ts",
  "packages/core/src/sim/analysis/jevAdvisory.ts",
  "packages/core/src/sim/executionBackend.ts",
  "packages/core/src/sim/integrationMatrix.ts",
  "packages/core/src/sim/analysis/analyzers.ts",
  "packages/core/src/sim/analysis/inspect.ts",
  "tools/performanceBudget.ts",
  "packages/core/src/sim/monteCarlo.ts",
  "packages/core/src/sim/step.ts",
  "packages/core/src/sim/timeBoundary.ts",
  "packages/core/src/sim/runFactory.ts",
  "packages/core/src/sim/observation.ts",
  "packages/core/src/sim/constraints.ts",
  "packages/core/src/sim/strategy/planner.ts",
  "packages/core/src/sim/session.ts",
  "packages/cli/src/lib/runConfiguration.ts",
  "packages/cli/src/lib/evaluation/providers/jev.ts",
  "packages/cli/src/lib/evaluation/providers/jev.schema.ts",
  "packages/cli/src/lib/evaluation/cache.ts",
  "packages/cli/src/runtime/workers/pool.ts",
  "packages/cli/src/runtime/workers/trial.ts",
  "packages/cli/src/runtime/workers/entry.ts",
  "packages/core/src/sim/simulator.ts",
  "packages/core/src/sim/offline.ts",
  "packages/core/src/sim/random.ts",
  "packages/core/src/testkit/conformance.ts",
  "packages/core/src/testkit/conformanceRun.ts",
  "packages/core/src/testkit/compareAmounts.ts",
  "packages/money/src/testkit/compareAmounts.ts",
  "tools/conformance.ts",
];

export const testFiles = [
  "packages/core/src/scenario/concreteValidator.test.ts",
  "packages/core/src/scenario/scenarioContract.test.ts",
  "packages/core/src/sim/analysis/analysisContract.test.ts",
  "packages/core/src/sim/analysis/eta.semantics.test.ts",
  "packages/core/src/sim/analysis/resetCycle.test.ts",
  "packages/core/src/sim/analysis/growth.fit.test.ts",
  "packages/core/src/sim/analysis/resetOptimization.test.ts",
  "packages/core/src/sim/analysis/distribution.test.ts",
  "packages/core/src/sim/analysis/experiment.test.ts",
  "packages/core/src/sim/analysis/checks.test.ts",
  "packages/core/src/sim/analysis/judge.test.ts",
  "packages/core/src/sim/analysis/flow.test.ts",
  "packages/core/src/sim/advance.test.ts",
  "packages/core/src/sim/analysis/analyzers.test.ts",
  "packages/core/src/sim/analysis/inspect.test.ts",
  "tools/performanceBudget.test.ts",
  "packages/core/src/sim/step.bulk.test.ts",
  "packages/core/src/sim/simulator.time.test.ts",
  "packages/core/src/sim/runFactory.test.ts",
  "packages/core/src/sim/observation.test.ts",
  "packages/core/src/sim/strategy/planner.regression.test.ts",
  "packages/core/src/sim/session.test.ts",
  "packages/cli/src/lib/runConfiguration.test.ts",
  "packages/cli/src/lib/evaluation/providers/jev.test.ts",
  "packages/core/src/sim/executionBackend.test.ts",
  "packages/core/src/sim/integrationMatrix.test.ts",
  "packages/cli/src/runtime/workers/pool.test.ts",
  "packages/core/src/testkit/conformance.test.ts",
  "packages/money/src/testkit/compareAmounts.test.ts",
  "tools/conformance.negative.test.ts",
];

const activeMarkdown = {
  type: "markdown" as const,
  files: ["docs/requirements/active/**/*.md"],
  symbol: "h2" as const,
  noEvidenceExclude: true,
  requireReview: true,
};

export const disabledClaimLedger = [
  {
    name: "planned requirements stay disabled until their feature PR",
    owner: "idlekit maintainers",
    scope: "docs/requirements/planned/**/*.md",
    activatesIn:
      "never as a whole: each requirement activates when its feature PR moves it into docs/requirements/active/",
    reason:
      "Feature requirements become active only when that PR adds a production host and an executed test. Do not enable this claim to fail the whole roadmap, and do not exclude those headings to turn it green.",
  },
] as const;

export const evidenceGraph: ITtscEvidenceGraphConfig = {
  claims: [
    {
      name: "active requirements have production implementations",
      type: "typescript",
      files: productionFiles,
      symbol: ["function", "property"],
      reference: activeMarkdown,
    },
    {
      name: "active requirements have executed test hosts",
      type: "typescript",
      files: testFiles,
      symbol: "function",
      reference: activeMarkdown,
    },
    {
      name: "executed tests cite the implementation they run",
      type: "typescript",
      files: testFiles,
      symbol: "function",
      reference: {
        type: "typescript",
        files: productionFiles,
        symbol: ["property", "function"],
        noEvidenceExclude: true,
        requireReview: true,
      },
    },
    {
      name: disabledClaimLedger[0].name,
      type: "typescript",
      files: productionFiles,
      symbol: "function",
      disabled: true,
      reference: {
        type: "markdown",
        files: ["docs/requirements/planned/**/*.md"],
        symbol: "h2",
        noEvidenceExclude: true,
      },
    },
  ],
};

/**
 * One object: this lint loader rejects an array config.
 * `files` is omitted because `evidence/graph` options have to sit on an
 * unscoped entry, and a `files` filter would also hide hosts the Program
 * reaches through imports. `documented` and `todo` are enabled on
 * `fixtures/evidence/base`, whose Program is only those sources.
 * `singular` stays off. These product files export more than one value.
 */
export const graphLintConfig = {
  plugins: { evidence },
  rules: {
    "evidence/graph": ["error", evidenceGraph],
    "evidence/review": "error",
  },
} satisfies ITtscLintConfig;

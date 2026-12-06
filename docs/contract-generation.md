# Contract generation

Korean version: [contract-generation_ko.md](./contract-generation_ko.md)

## What is registered

`contractRegistry` in `packages/core/src/scenario/scenarioContract.ts` lists `idlekit.scenario.v1` and `idlekit.analysis.artifact.v1`. `PR-09` appends `idlekit.eta.estimate.v1` from `typia.json.schema<EtaEstimateV1, "3.1">()`. `PR-10` appends `idlekit.reset-cycle.v1` from `typia.json.schema<ResetCycleArtifactV1, "3.1">()`. `PR-12` appends `idlekit.growth-fit.v1` from `typia.json.schema<GrowthFitArtifactV1, "3.1">()`. `PR-11` appends `idlekit.reset-policy.v1` from `typia.json.schema<ResetPolicyArtifactV1, "3.1">()`. `PR-13` appends `idlekit.distribution.v1` from `typia.json.schema<DistributionArtifactV1, "3.1">()`. `PR-14` appends `idlekit.experiment.v1` from `typia.json.schema<ExperimentArtifactV1, "3.1">()`. `PR-17` appends `idlekit.balance-checks.v1` from `typia.json.schema<BalanceCheckDocumentV1, "3.1">()`. `PR-18` appends `idlekit.judge.v1` from `typia.json.schema<JudgeReportV1, "3.1">()`. `PR-15` appends `idlekit.flow.v1` from `typia.json.schema<FlowReportV1, "3.1">()`. `PR-16` appends `idlekit.advance.v1` from `typia.json.schema<AdvanceReportV1, "3.1">()`. `PR-19` appends `idlekit.jev.advisory.v1` from `typia.json.schema<JevAdvisoryV1, "3.1">()`. The analysis entry is `typia.json.schema<AnalysisArtifactV1, "3.1">()`. Do not point that list at every legacy output schema. CLI output schemas under `docs/schemas/*.output.schema.json` stay handwritten. `eta.output.schema.json` stays handwritten. Replay `artifact.v1.schema.json` is not this contract.

`scenario.v1.fields.json` is names, const values, and descriptions copied from the generated schema. Design intent, example numbers, and Korean text stay in authored docs.

## Runtime difference

The schema text sets `additionalProperties` to false. `typia.createValidate<ScenarioV1>()` still allows an unknown key. `validateScenarioV1` allows it too. Do not treat the schema text as a new rejection of existing scenario files.

Node.js and browser runtimes are not part of the v1 compatibility contract.

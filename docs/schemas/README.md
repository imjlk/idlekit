# Output JSON Schemas

Korean version: [README_ko.md](./README_ko.md)

These are the canonical JSON output contracts for the CLI.

## Schemas

- `simulate.output.schema.json`
- `eta.output.schema.json`
- `compare.output.schema.json`
- `doctor.output.schema.json`
- `evaluate.output.schema.json`
- `experience.output.schema.json`
- `setup.output.schema.json`
- `tune.output.schema.json`
- `ltv.output.schema.json`
- `calibrate.output.schema.json`
- `artifact.v1.schema.json`
- `replay.verify.output.schema.json`
- `kpi.regress.output.schema.json`
- `chart-data.v1.schema.json`
- `runtime.verify.output.schema.json`

Engine integration documents (not CLI `_meta` outputs): `engine-params.v1.schema.json` is the engine-neutral export of `idk export engine --target generic`, and `import-mapping.v1.schema.json` is the mapping config of `idk import scenario --mapping`. See [Game engine integration](../engine-integration.md).

`cohort-batch.v1.schema.json` is an input contract, not an output: the cohort batch read by `idk telemetry` and `idk calibrate --cohort`. See [Player telemetry](../player-telemetry.md#cohort-batches).

`docs/schemas/generated/scenario.v1.schema.json` is the generated structural schema for `ScenarioV1`. `docs/schemas/generated/analysis.artifact.v1.schema.json` is analysis artifact v1. `docs/schemas/generated/eta.estimate.v1.schema.json` is the ETA estimate. `docs/schemas/generated/reset.cycle.v1.schema.json` is the reset-cycle artifact. `docs/schemas/generated/growth.fit.v1.schema.json` is the growth fit. `docs/schemas/generated/reset.policy.v1.schema.json` is the reset-policy artifact. `docs/schemas/generated/distribution.v1.schema.json` is the distribution artifact. `docs/schemas/generated/experiment.v1.schema.json` is the experiment artifact. `docs/schemas/generated/balance-checks.v1.schema.json` and `docs/schemas/balance-checks.v1.schema.json` are the balance-check document. `docs/schemas/generated/judge.v1.schema.json` and `docs/schemas/judge.output.schema.json` are the rules judge report. `docs/schemas/generated/flow.v1.schema.json` and `docs/schemas/flow.v1.schema.json` are the flow report. `docs/schemas/generated/advance.v1.schema.json` and `docs/schemas/advance.v1.schema.json` are the guarded advance report. `docs/schemas/generated/jev.advisory.v1.schema.json` and `docs/schemas/jev.advisory.v1.schema.json` are the opt-in Jev advisory report. None of those is a CLI `_meta` schema. Handwritten `docs/schemas/jev.judge.output.schema.json` is the `idk judge --provider jev` JSON output, which holds the rules report, the advisory, and `_meta` by reference. Handwritten `eta.output.schema.json` stays the legacy ETA output. Replay `artifact.v1.schema.json` stays the replay envelope. See [Contract generation](../contract-generation.md), [Analysis contracts](../analysis-contracts.md), [ETA semantics](../eta-semantics.md), [Reset cycle execution](../reset-cycle.md), [Reset policy analysis](../reset-cycle-analysis.md), [Growth classification](../growth-classification.md), [Simulation distribution](../simulation-distribution.md), [Parameter experiments](../parameter-experiments.md), [Balance checks](../balance-checks.md), [Optional analysis judge](../optional-analysis-judge.md), [Flow observability](../flow-observability.md), [Guarded analytic advance](../guarded-analytic-advance.md), and [Jev integration](../jev-integration.md).

`chart-data.v1.schema.json` is the `idlekit.chart-data.v1` chart data that `--chart-data-out` writes. It is not a stdout JSON output and carries no `_meta`. See [Charts and decision hints](../chart-interpretation.md).

## Built-in model params

`docs/schemas/models/<id>.params.v1.schema.json` is the structural schema of `scenario.model.params` for each built-in model: `exponential`, `prestige`, `multi-currency`, and `production-chain`. They are generated from the models' zod schemas with `bun run models:schemas` and checked with `bun run models:schemas:check` and a core unit test. `validateScenarioV1` still checks cross-references, duplicate ids, recipe cycles, and `> 0` amounts. See [Built-in models](../models/README.md).

## Notes

- Schemas apply to `--format json` outputs, except `chart-data.v1.schema.json`, which describes the `--chart-data-out` file
- Every `--format json` output includes reproducibility metadata in `_meta`; chart data files do not
- `_meta` typically includes `command`, `contractVersion`, `schemaRef`, `cliVersion`, `gitSha`, `pluginDigest`, and scenario or telemetry hashes
- `simulate`, `experience`, `ltv`, and `evaluate` may add optional `effectiveRunHash`, `effectiveEngine`, and `stageScope`. Those fields are not required. `scenarioHash` stays the original scenario object.
- Replay artifacts require `runId`, `seed`, `scenarioHash`, `gitSha`, `pluginDigest`, and `resultHash` inside their replay verification block

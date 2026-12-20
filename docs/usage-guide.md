# idlekit CLI Reference

Korean version: [usage-guide_ko.md](./usage-guide_ko.md)

Choose your entrypoint first:

1. Start your own game: [start-here-cli-designer.md](./start-here-cli-designer.md)
2. Study the canonical real-game example: [virtual-scenario-design.md](./virtual-scenario-design.md)
3. Learn the command loop: [tutorial-step-by-step.md](./tutorial-step-by-step.md)

## Environment

- Bun 1.4.2+
- repository workflow: `bun install`, `bun run typecheck`, `bun run test`, `bun run build`

## CLI modes

Development:

```bash
bun run --cwd packages/cli dev -- --help
```

Built output:

```bash
bun run --cwd packages/cli build
bun packages/cli/dist/main.js --help
```

Installed CLI:

```bash
bun add -g @idlekit/cli
idk --help
```

## Common commands

```bash
idk init scenario --wizard true --track personal --preset builder --out ./my-game-v1.json
idk validate <scenario> [more scenarios...]
idk simulate <scenario> --format json
idk experience <scenario> --format json
idk evaluate <scenario> --format md
idk review evaluate <scenario>
idk review compare <a> <b>
idk review doctor
idk compare <a> <b> --metric endNetWorth --format json
idk compare <a> <b> --metric endNetWorth --seeds 10 --format json
idk compare <a> <b> --bundle design --format json
idk compare <a> <b> --metric visibleChangesPerMinute --session-pattern short-bursts --days 7 --format json
idk tune <scenario> --wizard true
idk tune <scenario> --tune <tunespec> --format json
idk setup completions --shell zsh
idk setup plugin-trust --plugin ./custom-econ-plugin.ts --out ./.idk/plugin-trust.json
idk ltv <scenario> --horizons 30m,2h,24h,7d,30d,90d --step 600 --fast true --format json
idk doctor --format md
idk doctor --fix true --shell zsh
idk completions zsh
idk replay verify <artifact> --format json
idk export engine <scenario> --target godot --out economy.tres
idk import scenario <table.csv> --mapping <mapping.json> --out scenario.json
idk verify runtime <scenario> --plugin ./runtime-plugin.ts --allow-plugin true --seed 7
```

`export engine`, `import scenario`, and `verify runtime` connect scenarios to Godot, Unity, and game-side code. See [engine-integration.md](./engine-integration.md).

## Design evaluation commands

`report` timeline net worth values each selected snapshot with the model's `netWorth` function, or uses current wallet money when the model has no valuation. It is not historical peak money. The core `buildTimeline` API accepts an optional `getNetWorth(state)` snapshot valuation alongside `formatNetWorth`.

- `experience`: session-pattern simulation, growth, milestones, and perceived progression
- `compare`: deterministic or design-facing A/B comparison
- `evaluate`: one-shot workflow for validate + simulate + experience + ltv
- `review evaluate`: Markdown design report built on top of `evaluate`
- `review compare`: Markdown comparison report built on top of `compare`
- `review doctor`: Markdown setup-health report built on top of `doctor`
- `tune`: strategy search against economy or experience-oriented objectives
- `ltv`: long-horizon monetization and value proxy estimation

`simulate`, `experience`, `compare`, and `experiment` take `--chart-out <file.svg>` and `--chart-data-out <file.json>`; the first three also take `--chart-max-points <n>` (default 512). They write a dependency-free SVG and the `idlekit.chart-data.v1` chart data next to the normal output, which stays unchanged. `experience --format md`, `review evaluate`, `review compare`, and `experiment --format md` include a `## Decision hints` section. In `experience` it comes before `## Next checks`; in `review evaluate` and `experiment` saved-file, balance-check, warning, or artifact sections can follow it. See [Charts and decision hints](./chart-interpretation.md).

## Compare SKU revenue by horizon

Run the [sample catalog](../examples/stage-combat/sku-catalog.json) from the repository root.

```sh
idk ltv examples/tutorials/01-cafe-baseline.json --horizons 7d,30d,37d --step 3600 --sku-catalog examples/stage-combat/sku-catalog.json --artifact-out sku-run.json --format json
idk replay verify sku-run.json
```

The pack costs USD 10. With a 12-day cooldown and two purchases per 30 days, purchases fall on days 0, 12 and 30. Excluding the end of each horizon gives USD 10, 20 and 30 per payer respectively. Use one purchase rule per SKU in each segment. The first period starts when the segment can first purchase the SKU. A cap without a period covers the whole horizon.

JSON includes `horizons[].sku.blendedPayerArppu` and `skuCatalog` for the longest requested horizon, even below one day. CSV adds `skuPayerArppu` and `skuCurrency`. LTV per user keeps the scenario's conversion, retention and revenue assumptions. Adding SKU spend per payer to LTV can double count purchases. Check the currency and replace placeholder assumptions before using the estimates.

The parsed catalog's `contentHash` contributes to the report identity. Moving an identical file keeps the same identity. Changing prices keeps the simulation seed but changes the default run ID. Keep the file at its recorded location for replay.

## Run configuration flags

`validate` checks the selected model and strategy against the loaded registries, including strategy parameters and factory defaults. It validates schemas without constructing the strategy. Load a custom strategy plugin explicitly with `--plugin` and `--allow-plugin true`. The core `validateScenarioV1(input, modelRegistry?, strategyRegistry?)` API keeps registry checks optional.

`report --include-milestones` and `--include-perceived` open a fresh model and strategy for experience, so the timeline cannot consume a one-shot script first. `tune` also starts each design objective and Monte Carlo draw from fresh candidate factories and parameters. Plugins that keep state in closures are rebuilt per seed and draw.

Programmatic candidate scoring may share stateless base models. Pass `model` and `modelRegistry` to rebuild a stateful model, and set `statefulModel: true` to reject a missing model source. Candidate model and strategy schemas are checked before any run; factory `create` still receives the original raw parameters.

`evaluate` compiles the scenario once. Simulate, experience, and ltv each open a fresh model and strategy from that plan.

- `--strategy` on `evaluate`, `simulate`, `experience`, `ltv`, and `review evaluate` is a registered strategy id. `greedy`, `planner`, and `scripted` remain built in. An unknown id is rejected. A plugin is not loaded just because the flag names it. `compare` and `review compare` still accept only those three builtins. The flag replaces the scenario strategy, which is then not built, so a scenario strategy that is not registered or has invalid params does not stop the run. Without the flag it still fails.
- `--engine` defaults to `number`. `scenario.engine` is recorded metadata and does not select the runtime. `breakInfinity` is an explicit engine. `breakEternity` is an unsupported error. A custom engine runs only from a trusted factory the caller already holds.
- `compare` (including `review compare`), `tune`, and `balance` also accept `--engine breakInfinity`. Compare/tune replay artifacts retain this option and distinguish it in their run identity. Their `_meta.effectiveEngine` names the engine that ran, and `tune --baseline-artifact` refuses a baseline from another engine. Balance retains decimal monetary results and targets in JSON/CSV; pass the same engine to refresh and `--check`. Time, count, and CSV parameter values remain finite JavaScript numbers. The model and strategy must support the selected engine.
- `--out`, `--artifact-out`, `--state-out`, and the `evaluate --out-dir` files never replace a file the command reads: a positional input, the file named by an input flag such as `--scenario`, `--baseline`, or `--rubric`, or a file reached through another input, such as the scenario an experiment spec names or a plugin's local import, including through a symlink or a hard link. A plugin's local imports are the files its `pluginDigest` covers; a module reached only through a computed `import()` specifier is outside both the digest and this guard. The command fails with `CLI_USAGE` and leaves the input unchanged. `simulate --resume state.json --state-out state.json` still saves the state in place.
- `--step` and `--fast` apply to simulate and ltv. On `evaluate` they reach experience only with `--consistent-overrides true`. The standalone `experience` command does not take `--step` or `--fast`. Session pattern and `--days` stay on experience.
- `scenarioHash` is still the original scenario object. `effectiveRunHash`, `effectiveEngine`, and `stageScope` are optional `_meta` fields. The hash ignores `generatedAt`, the working directory, and absolute paths. It keeps `--plugin` order, because a later plugin replaces an earlier one with the same model or strategy id. Each `pluginDigest` value covers the plugin file and the files it reaches through local imports (`./`, `../`, absolute paths, `file:` URLs), keyed by their path from the plugin directory. A plugin without local imports keeps its file sha256. Installed packages and other bare specifiers are not hashed. `--plugin-sha256` and the trust file pin the plugin file alone. `TC-05` registers `ScenarioV1` on the contract generator. `idlekit.resolved-run-configuration` stays a CLI plan id and is not a generated schema.
- Amount goals such as `money >= 1aa` use `parseMoney` on the amount path for both the number engine and `breakInfinity`. `1e400` stays on `breakInfinity` and is not converted with `Number` first.
- `--seed` on `simulate`, `experience`, `evaluate`, `compare`, `tune`, and `ltv` must be an integer in `0..4294967295` (an unsigned 32-bit value). The RNG reduces its seed to 32 bits, so a fractional, negative, or larger value used to be recorded in `_meta.seed` while a different stream ran. Such values now fail with `CLI_USAGE` before the run.
- `compare --seeds <n>` (and `review compare --seeds <n>`) runs A and B on `n` paired seeds, an integer from 2 to 1000. Starting at index 0, the command takes the first `n` distinct values of `logicalDrawSeed(seed, i)`, skipping repeats. The base seed comes from `--seed` or the default. Increasing `n` preserves earlier trials. Use `compare --seed <trial seed>` to reproduce one trial. Each metric counts the seeds where A wins, B wins, or they tie, drops the ties, and puts an exact (Clopper-Pearson) 95% interval on B's share of the rest. `better` is `b` when the interval lies above one half, `a` when it lies below, `tie` when every seed ties, and `inconclusive` otherwise. A unanimous split needs at least 6 decided seeds to clear 95%. `measured` holds each side's lower-median trial, and `seeds` lists the counts, the interval, each side's range, and every trial. A comparison warning from any trial withholds the metric (`undetermined`), and `_meta.comparisonWarnings` lists the trial seeds that raised it. `--seeds` changes the run id but not the default seed. It does not draw charts: chart one trial with `--seed`.
- Strategy parameter checks default to legacy raw. The internal schema adapter is not the external Standard Schema package.

`simulate.durationSec` counts online tick seconds. `totalElapsedSec` also includes credited offline tick seconds and elapsed time retained in a resumed save. New saves preserve this total in `meta.totalElapsedSec`; older saves fall back to their timestamp offset for the saved portion. Action-log `elapsedSec` counts tick seconds before the action (including prior credited session segments), while `t` remains the absolute timestamp. LTV uses that elapsed clock for `timeToFirstUpgradeSec`, so large initial timestamps do not round this KPI.

For in-memory `runScenario` and `applyOfflineSeconds` results, import `runElapsedSec` from `@idlekit/core` and use `runElapsedSec(run)` for simulated duration. It reads `run.stop.elapsedSec`, the sum of tick seconds. At a large initial `state.t`, `run.end.t - run.start.t` can round differently: ten 0.1-second ticks starting at `1e15` simulate about one second but move the timestamp by 1.25 seconds. A result without a stop record falls back to the timestamp difference. A `budget` stop reports only the time actually simulated; use `assertHorizonReached(run, label)` when your calculation requires the requested horizon.

For `simulateSessionPattern`, use `summary.elapsedSec` for wall time, `summary.activeSec` for active tick seconds, and `summary.offlineCreditedSec` for offline reward tick seconds. The aggregate `session.run` has no per-run stop record, so `runElapsedSec(session.run)` uses the timestamp fallback. `summary.rewardSec` is likewise a reward timestamp difference; the active and offline credited totals are the fields to use for simulated tick seconds.

`simulateSessionPattern` also takes an optional `prepareOffline` callback. It runs synchronously once per nonempty absence, before that gap's reward ticks, with `ctx`, `model`, a state snapshot, `seconds`, `wallStartT`, `wallEndT`, and the current policy snapshot. It may return a `model`, `stepSec`, or cap/decay `policy` for that gap only; `{}` as the policy removes cap and decay, and the action policy stays in `scenario.run.offline.actions`. The SDK still runs the reward ticks, goals, until checks, and wall and reward accounting, so credited and lost seconds follow the prepared policy. It is an SDK callback, not a scenario JSON field. See [Game-specific offline settlement](../packages/core/README.md#game-specific-offline-settlement) for the one-tick settlement pattern.

The callback also receives `nextActiveBlock`, the next scheduled visit or `null` for the final absence. A goal or `until` can end the run before a scheduled visit. To count actual returns, count active segments with positive duration immediately following an offline segment in `session.segments`. For revenue per active player-day, `summary.activeDays` counts each schedule day with simulated play once. The example settles two absences and records one return. [Runnable SDK example](../examples/session/offline-preparation.ts)

Recommended interactive order:

1. `idk init scenario --wizard`
2. `idk review doctor`
3. `idk review evaluate`
4. `idk review compare`
5. `idk tune --wizard`

## Completions and metadata

- `idk completions zsh|bash|fish|powershell`: emit shell completion script
- `idk complete -- <args...>`: dynamic completion protocol endpoint
- `idk doctor`: validate generated metadata, completions wiring, and Bun runtime assumptions. A missing completions block in the shell rc is a warning (`warn`, `severity: "warning"` in JSON) and does not fail the overall result
- `idk doctor --fix`: apply the managed completions block and optionally generate plugin trust output
- `idk doctor --format md|json`: automation/setup report path
- `idk review doctor`: human setup review path
- `idk setup completions`: install the managed completions block directly
- `idk setup plugin-trust`: generate a sha256 trust file for plugin-based runs

## Genre presets

`idk init scenario --preset cookie-clicker|tycoon|prestige-heavy|crafting|session-arcade --out ./game.json` writes one genre scenario on a built-in model. See [examples/genres](../examples/genres/README.md) for the tutorial.

## Wizard flows

- `idk init scenario --wizard`: interactive scenario scaffold generation
- `idk tune --wizard`: interactive TuneSpec generation before the tune run
- `idk doctor --wizard`: interactive setup for completions and plugin trust

## Release scope

The shipped analysis scope includes flow diagnosis, guarded analytic advance, the opt-in Jev judge, and an explicit worker pool. Flow does not judge health. Guarded advance skips only when analytic income matches fixed-step income. Jev runs only for `idk judge --provider jev` and is not a numerical verdict. The worker pool is explicit; the default backend stays local and sorts by logical index. No `idk` command selects the pool and the CLI package exports no library entry, so the shipped CLI does not reach it yet. They are optional at run time, not optional in the release check: `tools/publish-gate.ts` runs the repository-wide `typecheck`, `test`, and `build`, which include their sources and tests, so a failure in any of them blocks publication. `createBreakEternityEngine` remains an unimplemented placeholder. The hand fixture is [../examples/analysis/integration-matrix.json](../examples/analysis/integration-matrix.json). This guide does not publish to npm. Node.js and browser runtimes are not part of the v1 compatibility contract.

## More guides

- [scenario-and-tuning.md](./scenario-and-tuning.md)
- [plugin-and-adapter.md](./plugin-and-adapter.md)
- [engine-integration.md](./engine-integration.md)
- [testing.md](./testing.md)
- [chart-interpretation.md](./chart-interpretation.md)

## Interpreting evaluate value estimates

Modeled LTV is undiscounted. A horizon of H days covers install days `[0, H)`: day 0 is the install day, as in telemetry and `calibrate`, and a fractional last day is prorated at that day's retention. Quantile keys are exact percents (`q50`, `q2.5`).

`evaluate --format md` labels end net worth in the scenario's game unit and displays the requested horizons alongside modeled LTV per user. Game wealth can be an input to a revenue estimate. Connecting it to actual sales requires an explicit exchange rate or conversion model, a revenue model, a currency, retention assumptions, and a horizon. State those assumptions and calibrate them against telemetry; the configured or default monetization parameters are estimates, rather than measured sales. The JSON output keeps the economy values and monetization fields available for your own conversion workflow.

`ltv` reports which value-bearing inputs fell back to built-in placeholders in `monetization.assumptions.defaulted` (for example `monetization.retention.d1` or `monetization.revenue.arppuDaily`) and prints the same list as a `[warning]` line on stderr. `monetization.assumptions.warning` is `null` when every retention anchor, `longTailDailyDecay`, `payerConversion`, `arppuDaily`, and `adArpDau` is authored in the scenario. Treat LTV values produced with defaults as placeholders, not estimates.

## Number display in output

The number engine writes amounts with `String(n)`, the shortest text that round-trips to the same double. JSON can therefore show a value such as `"81276.59999999998"`. That is the exact value the run produced. JSON, CSV, replay artifacts, and saved state keep this lossless text, because resume, replay verification, and run hashes depend on it.

`--format md` is human output. Plain decimal values in Markdown tables and blocks are rounded to 12 significant digits with trailing zeros removed (`81276.59999999998` shows as `81276.6`). Integers, exponent or engine-specific text such as break_infinity `1.5e300`, and non-numeric strings are unchanged. Round in your own tooling if you need a different precision for JSON or CSV.

Use [`calibrate --observed-through-day N --scenario scenario.json`](./player-telemetry.md)
to compare a fully observed install cohort with the scenario's explicit retention
assumptions. It keeps future days unobserved and emits a retention-only patch.
For several cohorts, `idk telemetry` compares them, detects drift against the
scenario, runs the patch → validate → re-run `ltv` loop with a before/after diff, and
plans retention A/B experiments; see [the telemetry loop](./player-telemetry.md#the-telemetry-loop).

Use `idk <command> --help` or `idk init scenario --help` to discover the installed options. An unwritable output file reports `OUTPUT_WRITE_FAILED` with the destination path and a writable-path hint.

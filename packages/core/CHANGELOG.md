# @idlekit/core

## 0.12.0 — 2026-12-21

### Minor changes

- [bc21dfab](https://github.com/imjlk/idlekit/commit/bc21dfab54c6c9f69e37294f7e931c946fe183d9) Add optional prestige reset support to `stage-combat@1`, machine-readable zero-reset diagnostics (`NO_PRESTIGE_MODEL` / `NO_RESET_IN_SCAN`) to `analyzePrestigeCycle`, and per-horizon structured `segments` and `skuMix` breakdowns in `idk ltv --sku-catalog` JSON output. — Thanks @imjlk!
- [4f96748c](https://github.com/imjlk/idlekit/commit/4f96748ce082c4fc0572372767bd4fb01a94303d) Add agentic workflow upgrades: live `method: "metric"` path binding for `idk evaluate --checks`, bundled `skills/idlekit/SKILL.md` and structured JSON CLI error envelopes (`--format json` / `--json`), multi-module (`modules[]`) and tiered step multiplier (`tierMultipliers[]`) progression in `stage-combat@1`, and closed-loop `idk optimize` handoff flags (`--out-scenario`, `--checks`, `--export-ts`). — Thanks @imjlk!

## 0.11.0 — 2026-12-20

### Minor changes

- [68cae4e5](https://github.com/imjlk/idlekit/commit/68cae4e55e99a73d0b0bbcf4bfd019f8ca6b98ae) Add built-in `stage-combat` model (deterministic sector/wave progression, boss timer check, and Soft Rewind), bottom-up SKU catalog & exact Markov/DP gacha pity LTV evaluator (`evaluateSkuCatalog`, `evaluateGachaPity`, `idk ltv --sku-catalog`), fix `prestige-cycle` so 0-reset intervals below `minRunSec` do not silently win when valid resetting intervals exist, and add `idk export engine --target ts` with optional `--tables` and `--ts-name`. — Thanks @imjlk!

### Patch changes

- [bb5d0822](https://github.com/imjlk/idlekit/commit/bb5d0822b8910ab213f1a3c7d192f358197ba312) Preserve combat progress across long steps, enforce SKU cooldowns and purchase caps together, and rank eligible prestige resets. Report payer revenue per horizon, verify catalog replay paths and prevent invalid TypeScript exports. — Thanks @imjlk!
- [2d955d4a](https://github.com/imjlk/idlekit/commit/2d955d4aa6c44422ff584e24bc894b0da977d9c3) Build with ttsc 0.41.2 and TypeScript 7.1.2. Update the typia runtime and regenerate contract metadata with typia 15.7.0. — Thanks @imjlk!

## 0.10.0 — 2026-12-12

### Minor changes

- [200fe5ec](https://github.com/imjlk/idlekit/commit/200fe5ec64aa66f675268842ca01a4a5ef596463) `idk telemetry drift` now applies a Holm family-wise correction over every checked cohort and day (`--alpha`, reported with each finding's adjusted alpha), and `--variant <id>` checks a treatment against its own scenario; core adds `detectBatchRetentionDrift`. Experiment enrollment rounds up to whole weeks, readout advice carries the adjusted `--alpha`, and `assignExperimentGroup` rejects empty or duplicate group ids.
  
  `telemetry patch` validates `--seed` as a uint32, lets `--strategy` replace an unregistered authored strategy, and records the plugin digest. Batch CSV keeps quoted values literal and rejects stray quotes, batch validation reports observation errors alongside field errors, `deepClonePreservingPrototype` keeps external Map keys, copies typed arrays and buffers, and offers a `DEEP_CLONE` hook (with `register` for cycles) for `#private` fields. Drift p-values use an exact binomial test, and session segments are labeled by the wall day they start. — Thanks @imjlk!
- [350c85ff](https://github.com/imjlk/idlekit/commit/350c85ff046686b57b0e8d5832cd2647dc85188f) `idk compare --seeds <n>` (and `idk review compare --seeds <n>`) runs A and B on `n` distinct paired seeds and ranks each metric by its seed wins. Comparisons discard simulation traces between trials, and reported intervals preserve which side of one half each bound falls on. Ties drop out, and B's share of the remaining seeds gets an exact 95% interval: `better` is `a` or `b` only when the interval excludes one half, `tie` when every seed ties, and `inconclusive` otherwise. Trial seeds derive from `--seed`, so each trial reproduces with `--seed <trial seed>`. The JSON adds `seeds` with the wins, interval, ranges, and trials, and Markdown adds seed columns and seed-aware decision hints. Single-seed compare hints now point to `--seeds`. Core adds `binomialProportionInterval` and `seedComparisonVerdict`. — Thanks @imjlk!

### Patch changes

- [98e296d6](https://github.com/imjlk/idlekit/commit/98e296d60c15bf0f10fcb10cbd7cea85a4782643) Fix confidence intervals in `summarizeSamples` and `quantileInterval`. Median intervals now include exact binomial cutoffs on small samples. Very high confidence levels preserve both quantile bounds and no longer make the mean interval throw. — Thanks @imjlk!
- [449ac422](https://github.com/imjlk/idlekit/commit/449ac42292ba99e5a9a1af4d7ebf2aca7cfa9fe4) Fix analysis and model correctness: Sobol first-order indices are centered, quantile intervals use exact binomial ranks, the expected stochastic factor follows the tick schedule, a grid search refuses a budget that would pin parameters, overflowing bulk quotes are dropped instead of aborting a Number-engine run, locked production-chain recipes stay out of the steady-state flow, build quotes boost only primary outputs, kept prestige levels no longer count toward the next gain, capped balances read at most their cap, `prestige-cycle` counts only an applicable pending reset, and the no-reset baseline reaches its horizon. `idk optimize`, `idk sensitivity`, and `idk reset-policy` accept `--engine`, and `idk optimize` evaluates its baseline when a tuned parameter uses its model default. — Thanks @imjlk!
- [d719f0e1](https://github.com/imjlk/idlekit/commit/d719f0e13f939af6a1c474b3876efc4b6bd6a159) Engine export and import now keep a scenario's results: a scenario without a strategy imports without one, the level table's income is priced once before prestige, unread sections such as `sim`, `constraints` and `design` survive the round trip, and an overflowing level table keeps its finite rows with a note. `idk validate` now rejects initial amounts such as `1K` that `simulate` cannot read. — Thanks @imjlk!
- [a0779798](https://github.com/imjlk/idlekit/commit/a0779798308445b8201cc83996f3477e2438d5f9) Charts and reports read more carefully. Compare JSON now marks metrics measured under mismatched conditions as `undetermined`, as the Markdown report and chart do, and keeps the raw ranking in `detail.measuredBetter`; single-seed A/B hints ask for more seeds instead of recommending a side. Until-only runs keep a bounded chart trace, chart SVGs drop XML-invalid characters and non-finite times, `log10Delta` is null unless both sides are positive, zero net worth is no longer reported as an overflow, experiment tables show `n/a` for Pareto without objectives, preformatted Markdown follows the decimal display policy, and the tycoon preset's bank line now fits under the gold cap.
  
  Chart SVGs derive their title and description ids from the chart content, so two charts inlined in one page keep their own accessible names, and the compare progression panel draws the same series for both sides. `createChartData` rejects a missing body for its kind. `simulate` checks chart paths before writing `--state-out`, and experiment hints no longer recommend a lever from a probe that violates a constraint. — Thanks @imjlk!
- [e160af9c](https://github.com/imjlk/idlekit/commit/e160af9c052e0761bca28a6006ec147a7b1d5f61) Fix built-in model edge cases: `> 0` amounts such as `"1e-400"` validate from their digits (the Number engine refuses them with `BuiltinModelRangeError`), prestige points floor without the fixed 1e-9 tolerance and a `log10` gain past `Number.MAX_VALUE` no longer overflows, soft caps and near-1 geometric prices keep precision, recipe ordering ignores zero inputs and no longer recurses, `analyzeProductionChain` refuses non-finite amounts, the published amount pattern accepts padding the runtime trims, and `ModelRegistry.list()` (and `idk models list`) shows each replaced `id@version` once. — Thanks @imjlk!
- [2662a589](https://github.com/imjlk/idlekit/commit/2662a589a7b8b45c0df64f6cfa867e4fdfc13cf2) Rebuild the packages with ttsc 0.40.1 and its lint, Evidence, Graph and bundler plugins. Update the typia runtime dependency and generated contract metadata to 15.6.0. The schema bodies are unchanged. — Thanks @imjlk!
- Updated dependencies: @idlekit/money@0.3.4

## 0.9.1 — 2026-12-01

### Patch changes

- [3595391](https://github.com/imjlk/idlekit/commit/3595391c5a516a947b2a42cca70623c4ada8a91a) Preserve shared Date and RegExp keys and sparse array slots when cloning simulation state for offline preparation and Monte Carlo draws. — Thanks @imjlk!
- [3595391](https://github.com/imjlk/idlekit/commit/3595391c5a516a947b2a42cca70623c4ada8a91a) Reject unknown session presets and invalid preset day counts. Schedule offline settlement from relative offsets so consecutive visits stay adjacent and short gaps keep their duration even with a large starting clock. — Thanks @imjlk!

## 0.9.0 — 2026-11-28

### Minor changes

- [12f1dca](https://github.com/imjlk/idlekit/commit/12f1dca208ab127dcafad72f924b08cb99adce66) `simulateSessionPattern` passes the next scheduled play block to `prepareOffline` as `nextActiveBlock`. With `createOfflinePreparer`, each Monte Carlo draw can use its own callback.

  `session.summary.activeDays` counts days with simulated play. Multiple visits on one day count once. A visit that crosses midnight counts both days if play occurs on each side.

  Add `advanceTimedWork` for model-owned jobs that charge on start and pay on completion. It splits accrual at each deadline, including follow-up jobs that finish within the same tick. — Thanks imjlk!

### Patch changes

- [5935aad](https://github.com/imjlk/idlekit/commit/5935aad72023698fc518992723d3e789fea23d93) Update the schema validator to Zod 4.6.7. — Thanks imjlk!
- [f0cd2ad](https://github.com/imjlk/idlekit/commit/f0cd2ad9f689270e6a8ed46c12c6e3b0ec42c51a) Size retention experiments using signed treatment assumptions and the most demanding equal-allocation budget. Explicit directionless MDEs conservatively cover both feasible directions. — Thanks @imjlk!

## 0.8.0 — 2026-11-05

### Minor changes

- [38a1255](https://github.com/imjlk/idlekit/commit/38a125500ce902923794d2136f2f2b73c1d75fef) Add game engine integration. `idk export engine --target generic|godot|unity` writes an engine-neutral `idlekit.engine-params` document, a Godot 4 `.tres` resource or JSON, or Unity JSON and CSV, with a level table computed by the model. `idk import scenario --mapping` turns CSV, JSON, or YAML economy tables into a validated `ScenarioV1`, with unit suffixes, time-unit conversion, and geometric or linear curve fits; an engine-params document imports without a mapping. `idk verify runtime` compares a game's own income and cost functions, exported by a plugin as `runtimes` (`RuntimeEconomyAdapter` in `@idlekit/core`), with the idlekit simulation on the same states and a fixed seed, and reports every difference. Schemas live in `docs/schemas`, and `examples/engine-integration` has Godot, Unity, import, and TypeScript runtime examples. — Thanks @imjlk!
- [29826a5](https://github.com/imjlk/idlekit/commit/29826a52089bbc22d3e756975307991ed5a60bad) Add a telemetry feedback loop on standardized cohort batches. `@idlekit/core` adds `validateCohortBatch`, `observeCohortBatch`, `compareCohorts`, `twoProportionSignificance`, `detectRetentionDrift`, `planScenarioRetentionUpdate`, `planRetentionExperiment` and `assignExperimentGroup`. The CLI adds `idk telemetry validate|compare|drift|patch|experiment`: multi-cohort comparison with significance hints, drift alerts that exit 2 with `--fail-on-drift`, an observe → patch → validate → re-run `ltv` workflow with a before/after LTV and pacing diff (exit 3 when no patch is ready), and retention A/B sample-size and observation-window planning. `idk calibrate --cohort` reads one cohort from a batch. The batch input schema is `docs/schemas/cohort-batch.v1.schema.json`; monitoring examples and an anonymization guide are in `docs/player-telemetry.md`. — Thanks @imjlk!
- [ea3d2c9](https://github.com/imjlk/idlekit/commit/ea3d2c9a7306b084614e3f32b5facb038dc6f214) Add four built-in models that need no plugin: `exponential` (geometric generator with `maxLevel` and a `pow`/`sqrt`/`log` soft cap), `prestige` (exponential generator plus a `prestige.reset` action and `Model.prestige` spec that `executeResetCycles` and `analyzeResetPolicies` pick up), `multi-currency` (capped secondary currencies, exchanges with fees, overflow/surplus auto-conversion, secondary-currency purchases quoted in primary value), and `production-chain` (recipes with batch time, build cost, unlock gates, storage backpressure, and `analyzeProductionChain` bottleneck analysis). The CLI registers them next to `linear`. Params JSON schemas live in `docs/schemas/models/`, tutorials `26` to `29` show each model, and `docs/models/` documents them. Existing scenarios and the `linear` model are unchanged. — Thanks @imjlk!
- [e6c941b](https://github.com/imjlk/idlekit/commit/e6c941b99f80f746164d27917a33e9da5012c9cd) Add advanced analysis. The `exponential` and `prestige` models take an optional seeded `stochastic` block (critical ticks, Poisson drops, timed events) that replays the same luck for a seed and varies it across Monte Carlo draws. `idk experience` Monte Carlo output adds `intervals` with mean and quantile confidence intervals (`summarizeSamples`). New `idk sensitivity` runs budgeted Morris or Sobol global sensitivity with a parameter importance ranking per objective, and `idk optimize` searches a design space by grid, random, or GA against milestone-time, session-pacing, net-worth, or LTV objectives with `--max-runs`, `--time-limit`, and a recorded seed; both read a design-study spec. New `idk reset-policy` wraps `analyzeResetPolicies` with reward-per-hour, ROI against never resetting, timing window, and stability insights, and core adds `analyzeResetLayers` as a multi-layer hook. `idk prestige-cycle` now counts the reset available at the end of each interval, so `pointsPerHour` no longer reads 0 when no reset is committed inside the interval. Tutorial `30-lucky-forge-v1.json` and `docs/advanced-analysis.md` show the new pieces. — Thanks @imjlk!
- [13ebba3](https://github.com/imjlk/idlekit/commit/13ebba39837a553a726cc87a3e54bcee66cb1000) Charts and decision hints without a GUI. `simulate`, `experience`, and `compare` take `--chart-out <file.svg>`, `--chart-data-out <file.json>`, and `--chart-max-points <n>` (default 512). They write a dependency-free SVG of money, net worth, and growth rate with milestone markers, plus A/B KPI change bars on `compare`. `experiment` writes a local-sensitivity heatmap. The chart data follows the versioned `idlekit.chart-data.v1` contract in `docs/schemas/chart-data.v1.schema.json`. Charted runs sample the runner trace and downsample with LTTB, so memory stays bounded; stdout results, `--out`, replay artifacts, and run hashes are unchanged, and replay commands leave the chart flags out. `experience --format md`, `review evaluate`, `review compare`, and `experiment --format md` add a `## Decision hints` section with bottlenecks, an adjustment direction, and a risk summary computed from the same report. `experiment --format md` now renders an Experiment Report with candidate, sensitivity, and hint sections and keeps the full artifact JSON in a closing `<details>` block; `--format json` is unchanged. Core exports `buildProgressionChartData`, `buildCompareKpiRows`, `buildSensitivityChartData`, `downsampleLttb`, and `renderChartSvg`. — Thanks @imjlk!

### Patch changes

- [312d7e4](https://github.com/imjlk/idlekit/commit/312d7e4432b67a89a90fb7df1a11c9ea2c303b7b) `--seed` on `simulate`, `experience`, `evaluate`, `compare`, `tune`, and `ltv` now accepts only integers in `0..4294967295`. Fractional, negative, or larger values were previously recorded in `_meta.seed` while the 32-bit RNG ran a different stream; they now fail with `CLI_USAGE`. `deriveDrawSeed` mixes the draw index with `Math.imul`, so draw indexes above about 3.4 million keep all 32 bits; seeds for smaller indexes are unchanged. `ltv` reports value-bearing monetization inputs that used built-in defaults in `monetization.assumptions` and warns on stderr. Markdown output rounds plain decimals to 12 significant digits for display, while JSON, CSV, artifacts, and state keep lossless values. Core money re-exports and the unimplemented `breakEternityEngine` placeholder are documented as such. — Thanks @imjlk!
- Updated dependencies: @idlekit/money@0.3.3

## 0.7.0 — 2026-11-01

### Minor changes

- [218f135](https://github.com/imjlk/idlekit/commit/218f1356ec80508cba1bc686815b3ecf2ca2ff90) Parameter experiments support `timeToMilestone` with an exact `milestoneKey` for first-prestige and unlock timing, including objectives, deadline constraints, and local sensitivity. The metric reads committed observations independently of retained logs and wallet resets, leaves unreached progress censored, and records the selected key in the artifact. Reach-time metrics now use elapsed committed ticks, avoiding duration rounding at large absolute state clocks. Action-derived milestones preserve tick-start timing, so an initial purchase reaches at zero seconds without a false deadline violation. Milestone observer facts include their committed phase to preserve tick-end timing even when a final partial tick cannot advance the absolute clock. — Thanks @imjlk!

### Patch changes

- [6152c1e](https://github.com/imjlk/idlekit/commit/6152c1efade3a72399e2367894eca70f7c3c74a2) LTV values change: an LTV horizon of H days now covers install days [0, H), so install-day (day 0) revenue is counted, as telemetry and `idk calibrate` index it. Earlier releases covered days 1..H, dropped day-0 revenue and charged a 0.5-day horizon at D1 retention; `estimateLtvPerUser`, `estimateLtvDistribution`, `idk ltv` and `idk evaluate` now report different, usually higher, values for the same inputs. LTV remains undiscounted. The distribution no longer clips a rising retention curve, so it agrees with the point estimate. `estimateLtvDistribution` uses `config.uncertainty` draws, quantiles and seed when they are omitted, labels quantiles with exact percent keys (`q2.5`, `q12.4`) instead of rounded ones that could collide, and rejects seeds outside the uint32 range. `retentionAtDay` and `progressionFactor` reject invalid inputs, and the argument and result types are exported (`LtvEstimateArgs`, `LtvDistributionArgs`, `LtvDistribution`). Cohort-mode `idk calibrate` omits revenue and uncertainty fields when the revenue columns are absent, and both calibration modes omit `monetization.acquisition` without an acquisition cost column, instead of reporting measured zeros. Calibration counts every install-day row as day-0 exposure in its per-day revenue rates, matching the LTV horizon, and no longer rejects large finite revenue whose intermediate squares overflow. — Thanks @imjlk!
- [83ff4b8](https://github.com/imjlk/idlekit/commit/83ff4b8654aac3ce3aacf3b71569f549c9aa16db) `compareScenarios` without a `measuredDecision` now rejects NaN or infinite measured values instead of ranking them. `idk compare` checks that end money or net worth is finite only for the metrics that rank it, so an ETA or design comparison that reaches its target before a later overflow keeps its result. Pacing decimal bounds now require digits after a decimal point, the same rule scenario amounts use. Flow diagnosis converts edge ratios whose intermediate product overflows but whose result fits, treats an exact total loss as zero, and rejects sample windows whose length overflows. Tuning scores never rank zero money above a smaller positive amount. The integration-matrix hand answer follows the runner's stop tolerance on very long horizons and rejects horizons beyond the safe integer range; `linearCoveredSec` is new. — Thanks @imjlk!
- [5632029](https://github.com/imjlk/idlekit/commit/563202919803b091ec1104073f4d2fa706883329) Rebuild the packages with ttsc 0.34.3 and its lint, Evidence, Graph, and bundler plugins. Update the typia runtime dependency to 15.2.2. Generated contract metadata now records typia 15.2.2; the schema bodies are unchanged. — Thanks @imjlk!
- [a9dedfa](https://github.com/imjlk/idlekit/commit/a9dedfaf955751464216406c68acd0f3220852e5) The local execution backend checks the abort signal again after each runner returns, so a batch cancelled while a synchronous runner was running reports that task as cancelled instead of ok and is never a full distribution. Judge rubric rules may pin `metricVersion`: a pinned rule reads only that version of its metric and is rejected as a missing ref when the artifact carries another version, while an unpinned rule (every existing rubric) still reads any version. Each diagnostic now adds a `metric-version:<n>` evidence ref for the version it read (the report shape is unchanged), and judge CSV and Markdown output show that version. The Jev projection uses the same reading selection. — Thanks @imjlk!
- [536d791](https://github.com/imjlk/idlekit/commit/536d79102b40937eb8ae9c634f2ebd75a831e71b) A censored `timeToMilestone` for `action.<id>.firstApplied` or `progress.first-upgrade` no longer proves an `lte` deadline equal to the horizon violated. These keys are recorded at the start of a tick, so a purchase that becomes affordable exactly at the horizon could still meet that deadline; the constraint is left unproven instead. Model-emitted keys and `prestige.first`, which are recorded at a tick end, keep the strict bound. — Thanks @imjlk!

## 0.6.0 — 2026-10-17

### Minor changes

- [925c646](https://github.com/imjlk/idlekit/commit/925c646d1de411dccebe562a769eedda27aa0ba7) Expose typed complete-cohort observation, retention comparison and patch planning through the public core API. Apply ready observed-retention patches to a validated scenario copy while preserving unobserved and non-retention assumptions. Retention-only input no longer needs invented zero revenue fields. The calibration CLI shares the same observation and planning implementation. — Thanks @imjlk!
- [8572fce](https://github.com/imjlk/idlekit/commit/8572fce69b1e8ecaf281778ad5fce0ac3204468c) Add a typed prepareOffline callback to simulateSessionPattern for per-gap models, tick intervals and credit policies. Games can apply offline-only bonuses, state-dependent caps and return effects while retaining SDK action filtering, goals, observations and wall-time accounting. Existing sessions keep their default behavior. — Thanks @imjlk!

### Patch changes

- [82c23b6](https://github.com/imjlk/idlekit/commit/82c23b6be0ec7c3e45bbba186ec6030e40d04871) Compare static monetary scenario values exactly as decimal strings, preserving ordering across number overflow, underflow, negative values and high-precision mantissas. Support the scenario format's alpha-infinite suffix notation, including suffixes combined with scientific exponents. Static monetary detail scores retain their original strings instead of mixing raw numbers with logarithms; measured comparisons are unchanged. Invalid decimal amounts now fail explicitly. — Thanks @imjlk!
- [965fd70](https://github.com/imjlk/idlekit/commit/965fd7087d8f44342e67f6080da4e62b5358efdb) Reject non-finite plugin money and net worth in comparison and tuning instead of reporting a winner or a successful floor score. Validate ETA measurements and custom objective scores, refuse empty tuning seed lists, and average finite seed scores with exact binary accumulation and final rounding to avoid overflow, cancellation loss, and seed-order dependence. Zero-money tuning diagnostics use the existing -300 scoring floor; unreachable ETA remains a valid outcome. Large finite amounts still work with breakInfinity. — Thanks @imjlk!

## 0.5.0 — 2026-10-17

### Minor changes

- [8fd29af1](https://github.com/imjlk/idlekit/commit/8fd29af11b49bdf7efa5d196fb2f4956cb6a1d79) Expose typed LTV point and seeded uncertainty estimates from the public core SDK. The CLI shares that implementation, with finite input, quantile-key and synchronous work-budget checks. Consumers no longer need private CLI source imports. — Thanks @imjlk!

## 0.4.1 — 2026-10-16

### Patch changes

- [81a6e50](https://github.com/imjlk/idlekit/commit/81a6e50b52260eb50170ec6d35c6f42cc06b863d) Rebuild the packages with ttsc 0.32.1 and align its lint, Evidence, Graph, and bundler plugins. Update typia to 15.1.0 and refresh generated contract metadata and toolchain integrity pins. Support the separate native Graph packages in toolchain diagnostics. — Thanks @imjlk!
- Updated dependencies: @idlekit/money@0.3.2

## 0.4.0 — 2026-10-14

### Minor changes

- [d2af4ce](https://github.com/imjlk/idlekit/commit/d2af4ce319d8af57ab85080dfc36f75d3f6ce82f) Aggregate analysis trials in logical order.
  
  - the default backend stays local and records worker spawn cost as zero
  - a Bun worker pool is explicit, serializes plain task JSON, and sorts results by logical index; no command selects it yet
  - a plugin root or digest is not widened, and a partial batch is not a full distribution — Thanks @imjlk!
- [1a720d5](https://github.com/imjlk/idlekit/commit/1a720d5750657283aec5d3b4668c2b1242dc241e) Keep Jev advice off the numerical verdict.
  
  - an opt-in provider posts an allowlisted projection and keeps Choice, Score, and Noul distinct
  - a provider failure, abstain, or warning stays beside the numerical report
  - the rules judge remains the default and does not call the network — Thanks @imjlk!
- [5d2e719](https://github.com/imjlk/idlekit/commit/5d2e7194c5f6dff7edc455eadacc9eab54c71d8f) Judge scenario metrics with a balance check file.
  
  - `idk evaluate --checks` compares a registered metric, operator, threshold, and unit
  - a missing or unknown metric does not pass as zero, and a mismatch is not rewritten into the baseline
  - `idk kpi regress` keeps its flags and maps the same rows through that check — Thanks @imjlk!
- [16a07ce](https://github.com/imjlk/idlekit/commit/16a07ce54e7244d35bc08f808094fe79759bbe69) Diagnose flow from observed throughput and capacity.
  
  - an optional observer sample records throughput, capacity, queue, and wait
  - a confirmed bottleneck needs a causal model or experiment that names the saturated process
  - a model without flow observations stays unsupported, and a growth stall is not a cause — Thanks @imjlk!
- [3770995](https://github.com/imjlk/idlekit/commit/37709952510cf47afacedc5c8be5ed867751ef61) Advise on a finished analysis artifact with a rules rubric.
  
  - `idk judge --provider rules` reads an analysis artifact and a versioned rubric
  - numeric thresholds stay on the balance-check engine and are not rewritten
  - an estimate or a missing metric does not become a measured pass — Thanks @imjlk!
- [c216a19](https://github.com/imjlk/idlekit/commit/c216a1914e7e16ac96588f5bd973fe3d03a978d2) Skip only an interval whose income integral matches fixed-step.
  
  - opt-in advance keeps fixed-step as the reference runner
  - a threshold, purchase, seed, or capacity boundary falls back and reports why
  - an approximation request is not applied — Thanks @imjlk!

### Patch changes

- [78c4ca0](https://github.com/imjlk/idlekit/commit/78c4ca0deb266345b0e6dd5f18208054a0b09d7b) Reject nonzero flow amounts that underflow to zero, and keep underflowed conversions and Little's law products inconclusive.
  
  Losses that round to Number 1 must also spell exactly 1 as a decimal. For example, `0.99999999999999999` was accepted and could turn a positive remaining flow into a total-loss conservation result; it is now rejected, while exact-one spellings such as `1.00` remain accepted. Decimal validation issues now describe the Number representability boundary, including conversion-to-zero underflow. — Thanks @imjlk!
- [539ca70](https://github.com/imjlk/idlekit/commit/539ca70947424ea271cbfbe058ed48ff123730cf) Record the selected integration scope and check small answers by hand.
  
  - flow, guarded advance, Jev, and worker execution stay optional capabilities
  - breakEternity stays unsupported
  - this change does not publish to npm — Thanks @imjlk!

## 0.3.1 — 2026-10-13

### Patch changes

- [fdf62ce](https://github.com/imjlk/idlekit/commit/fdf62cee4ec8c91ff84d4c8ac0f3188de230121a) Reject nonfinite reset-cycle checkpoint fields and unmatched RNG resumes before restore hooks run, and skip resume conformance for either unpaired strategy state hook. — Thanks @imjlk!
- [3f2c4b9](https://github.com/imjlk/idlekit/commit/3f2c4b97ab295375cd1798ac69f01240d0526501) Keep online and offline reset wall timestamps inside their segment and align scenario preflight with the runner's zero-tick stops and finite first-tick checks. — Thanks @imjlk!
- [fc3fc9b](https://github.com/imjlk/idlekit/commit/fc3fc9b1a75ce3c00260c87dccf3e73a252148b9) Parse scientific money suffixes without intermediate overflow and keep small finite amount signs consistent with analysis artifact validation. — Thanks @imjlk!
- Updated dependencies: money@0.3.1

## 0.3.0 — 2026-10-12

### Minor changes

- [71504bd](https://github.com/imjlk/idlekit/commit/71504bd4169e1db7212f99471da5295bf021c239) Register growth and ETA analyzers without a second numeric engine.
  
  - `idk analyze <id>` runs a registered analyzer and keeps `idk eta`, `idk growth`, and `idk prestige-cycle`
  - a short observation returns insufficient-data instead of a silent long run
  - plugin analyzers still require the existing allow, root, and sha256 checks — Thanks @imjlk!
- [1c922e1](https://github.com/imjlk/idlekit/commit/1c922e1ee361f4a193d012e5b1a463e60a1aea1f) Compare registered model and policy parameters with local one-at-a-time experiments.
  
  - `idk experiment <spec>` is a new command and does not replace `idk tune`
  - censored reach times stay null instead of the horizon
  - Pareto does not treat an unknown objective as a better point
  - candidates start from the referenced scenario, run to the horizon, and average every seed — Thanks @imjlk!
- [1f9d87c](https://github.com/imjlk/idlekit/commit/1f9d87c1f66255b191403af63b6909a2727877f8) Report censored simulation draws separately from completed quantiles.
  
  - population p95 stays unavailable when the common horizon does not cover it
  - experience no longer fills a missing first visible change with active time or zero
  - logical draw seeds do not depend on worker count — Thanks @imjlk!
- [3d98c35](https://github.com/imjlk/idlekit/commit/3d98c35c3897aec8004b8ff7c296d991439fa37b) Explain a resolved run plan before it starts.
  
  - `idk inspect` reports the engine, stage step, horizon, and capability knowledge without a tick
  - a planner expansion is an upper bound, and a wide number-engine decimal is a warning
  - plugin modules stay unloaded unless `--resolve-plugins` passes the existing trust checks — Thanks @imjlk!
- [24ef572](https://github.com/imjlk/idlekit/commit/24ef572763f63395a9e1bae2c2dcaf7f89753c82) Add analysis artifact v1 without replacing ScenarioV1 or CLI metadata.
  
  - money, net worth, prestige points, and milestone goals share one predicate
  - model capabilities are registered outside Model and do not score missing flow as zero
  - contracts:check compares the generated artifact schema and does not rewrite it
  - CLI output keeps contractVersion 1.4.0 and links the artifact beside _meta — Thanks @imjlk!

### Patch changes

- [bb36b82](https://github.com/imjlk/idlekit/commit/bb36b8236d9e07f0605e3d24028f993155347500) Correct ETA goal meaning without replacing the legacy seconds field.
  
  - large ratios are divided in the Engine before a finite seconds number
  - exact is not implied by a constant-income hint when a boundary exists
  - a missed horizon is censored on the new estimate and still numeric on the legacy field — Thanks @imjlk!
- [3b087b0](https://github.com/imjlk/idlekit/commit/3b087b0f340b1fe21dd61395f2ab008a53ed4325) Reject nonfinite amount strings and contradictory numeric signs in analysis semantic validation. Preserve sparse array slots as JSON null, and treat omitted capabilities on registered model adapters as unsupported. — Thanks @imjlk!
- [daeb02f](https://github.com/imjlk/idlekit/commit/daeb02fa4665b10543e2a1192966032e428a6179) Reject nonfinite amounts and targets in shared money, net worth, and prestige goals.
  
  - invalid inputs omit reached and method instead of claiming the goal was met
  - absent net worth remains unsupported unless wallet fallback is requested
  - existing custom met predicates continue to work — Thanks @imjlk!
- [98ba164](https://github.com/imjlk/idlekit/commit/98ba16487b15c4d2f3d3e10a4707d00e1883297f) Separate growth shape from legacy log-slope buckets.
  
  - slow and fast exponentials share a shape and keep different speeds
  - zero, negative, and short traces are not reported as a speed claim
  - the existing growth report and net-worth fallback stay in place — Thanks @imjlk!
- [21c00ea](https://github.com/imjlk/idlekit/commit/21c00ea688055f79055b4eb30baac011ec464017) Compare reset intervals with a measured recovery time and an empirical stability report.
  
  - committed reward stays separate from the uncommitted tail and from opening stock
  - recovery is a threshold crossing or censored, not `min(interval, horizon)`
  - stability uses windows and tolerances, and it does not prove a steady state — Thanks @imjlk!
- [5bce344](https://github.com/imjlk/idlekit/commit/5bce3446819140362f604a540bb57ca493459fae) Run a reset cycle as a committed action instead of copying the requested cycle count.
  
  - each completed interval pays and applies one reset without an extra income tick
  - a refused cost, condition, or cooldown is recorded and pays no reward
  - reward gained by the reset does not include stock already held — Thanks @imjlk!
- [a6452e2](https://github.com/imjlk/idlekit/commit/a6452e2cda4f0c9655e215ccf26672fa7ce3e6a9) Generate the ScenarioV1 structural schema from the TypeScript type.
  
  - `typia.json.schema` OpenAPI 3.1 is the checked artifact
  - `contracts:check` compares bytes and does not rewrite tracked schemas
  - `validateScenarioV1` stays the semantic runtime gate
  - unknown keys stay allowed at runtime even though the schema text sets `additionalProperties` to false
  - analysis DTOs can append to `contractRegistry` later; existing DTOs are not migrated here — Thanks @imjlk!
- [38c9836](https://github.com/imjlk/idlekit/commit/38c98360e701bb087295b59825fe51f3ccd74537) Keep ETA validity and exactness aligned with engine comparison and wallet settlement.
  
  - reject positive ETA ratios lost to zero during engine division
  - reject income in a different wallet or target unit
  - expose optional Engine comparisonIsExact metadata and keep tolerant or unknown comparisons analytic-local
  - preserve legacy seconds while limiting exact labels and reach brackets to declared strict comparators — Thanks @imjlk!
- Updated dependencies: money@0.3.0

## 0.2.1 — 2026-10-11

### Patch changes

- [c915f08](https://github.com/imjlk/idlekit/commit/c915f0831f7bfe884e57e9411c992a91053a781d) Publish registry metadata with concrete internal dependency versions.
  
  - `@idlekit/core@0.2.0` and `@idlekit/cli@0.2.0` were published with `workspace:*` in their registry dependencies, so npm and Bun could not install them; their tarballs already named `0.2.0`
  - the release rewrites every package manifest before Sampo's dry run and real publish, and restores it afterwards, because npm sends the manifest it read before `prepack`
  - package contents, exports, and CLI behavior are unchanged — Thanks @imjlk!

## 0.2.0 — 2026-10-09

### Minor changes

- [7bbaf97](https://github.com/imjlk/idlekit/commit/7bbaf977429d30a4e93589b6baa5320272b0327d) Route package check and money/core emit through ttsc, and stop treating an unresolved typia generic as a user-input error.
  
  - `typiaStandardSchema()` now throws `TypiaTransformMissingError`. That breaks callers who caught a failed Standard Schema result, so core is a minor bump while the package is still `0.x`: `^0.1.0` does not take `0.2.0`. A v1 major stays off until the release-process migration gates are ready. Callers that still want a failed result use `standardSchemaFromValidate()`.
  - add `standardSchemaFromValidate()`, `ConcreteQuota`, `validateConcreteQuota`, and `concreteQuotaSchema`
  - CLI flags and the `#!/usr/bin/env bun` shebang are unchanged — Thanks @imjlk!
- [9f28ee9](https://github.com/imjlk/idlekit/commit/9f28ee9537eb5d7b8bae0ae0c5e39cad16a16dda) Require Bun >=1.4.2 for all packages. Upgrade the Bun runtime and CI pins before installing this release, or retain an already installed previous package version and lockfile until the runtime can be upgraded. Follow the migration guide at https://github.com/imjlk/idlekit/blob/main/docs/bun-14-migration.md. — Thanks @imjlk!
- [ba8ad1f](https://github.com/imjlk/idlekit/commit/ba8ad1ff2d644ac9f7b2d99abee13ddd47a5f465) Add a design-decision analysis layer on top of the deterministic economy simulator.
  
  - add worth-aware growth analysis, milestone analysis, session-pattern simulation, and core Monte Carlo helpers in `@idlekit/core`
  - add the `idk experience` command for pacing, milestone, and perceived progression evaluation
  - extend compare/report/KPI flows with design-facing metrics such as milestone timing, visible progression rate, and no-reward gaps
  - document `design` and `analysis.experience` scenario fields and update tutorial/template flows around session patterns and experience checks — Thanks @imjlk!
- [3f7e9b1](https://github.com/imjlk/idlekit/commit/3f7e9b1bae6f6c53a3c1e8f800d14c9c41aad20f) Allow money ticks to return compact counts and applied/flushed amounts without retaining events. Fast simulations and planner previews use these facts to preserve observation counters and reward gaps while avoiding discarded event objects. Reuse each policy's computed precision gap for its threshold check. — Thanks @imjlk!

### Patch changes

- [cb9b1ef](https://github.com/imjlk/idlekit/commit/cb9b1ef41a4d645e1a01c7e9c8a391ff5d3db39e) Keep report experience sections and tuning design objectives independent of earlier economy runs. Rebuild candidate models and strategies per seed, analysis run, and Monte Carlo draw while preserving the candidate parameters and run overrides. Validate candidate parameters before running and refuse a declared stateful model without a factory source. — Thanks @imjlk!
- [10a4370](https://github.com/imjlk/idlekit/commit/10a4370a2ab9b1c624ca666158e3d7147346188d) Keep the planner's first wait, and keep rollout off the live state.
  
  - a leading wait stays a wait, so `decide()` returns no action for that step
  - rollout uses `stepOnce` on a cloned state and does not call the live emitter
  - `minPrestigeIntervalSec` shares one cooldown decision with the committed step
  - a missing last reset is unanchored and is not rewritten as a past time
  - the checkpoint records a committed reset time and omits it for a legacy resume
  - beam, horizon, branching, and rollout budget are capped
  - the search report is not a global optimum
  - `idlekit.prestige-cooldown` and `idlekit.planner-search` are not registered with a contract generator; that waits until TC-05 — Thanks @imjlk!
- [5ce2b54](https://github.com/imjlk/idlekit/commit/5ce2b54aa9b9495382c495d7ac74e3e5dbaefb6f) Value report timeline net worth from each selected snapshot's holdings, falling back to its current wallet rather than historical peak money. — Thanks @imjlk!
- [b741eb1](https://github.com/imjlk/idlekit/commit/b741eb12909ed15fae5026c82e06f71676a8a4ac) Document how consumers read simulated tick seconds separately from absolute reward timestamps and session wall time, including large-clock rounding and legacy stop-record fallback. Remove superseded OpenTUI/React dependency claims from the pending release notes after the Gunshi migration. — Thanks @imjlk!
- [fa0fbd8](https://github.com/imjlk/idlekit/commit/fa0fbd898210cd4cfdc24ceda73947299493d82a) Validate strategy structure, registered ids, explicit parameters, and factory defaults before recommending simulation. Registry-aware scenario validation remains optional and does not construct plugin strategies. — Thanks @imjlk!
- [7a40e57](https://github.com/imjlk/idlekit/commit/7a40e5742db366d485fa771ff4ca22cd6f032361) Keep economy counters independent of event retention and fast money-event omission.
  
  - observation counts money facts even when the retained log omits them
  - `observation.enabled: false` reports missing counters and null rates
  - session stats merge child observations, including a cross-boundary reward gap
  - a legacy event fallback stays incomplete and does not present a summed observation
  - trace and action-row budgets are separate from the event log
  - milestone and goal caps mark coverage partial
  - a throwing observer becomes `ObservationError` and is not a successful run
  - `idlekit.run-observation` is not registered with a contract generator; that waits until TC-05 — Thanks @imjlk!
- [58b42e4](https://github.com/imjlk/idlekit/commit/58b42e45b28e77602cea6e376908c412ce6cdffa) Start each independent trial from its own model, strategy cursor, and vars.
  
  - `createRunFactory` distinguishes fresh, continue, and resume
  - a fresh Monte Carlo draw restores `snapshotState` or builds a new factory instance
  - continue keeps the strategy cursor and the same model instance
  - resume restores the existing strategy snapshot and does not add fields to `SimStateJSON`
  - `compileScenario` copies `initial.vars` with `deepClonePreservingPrototype`
  - execution and preview RNG streams are derived from the logical trial id and are not mixed
  - a stateful closure with no factory and no snapshot hooks throws `RunIsolationError`
  - deep-cloning a function closure is not isolation
  - `ExecutionPlan` and `RunCheckpoint` are not registered with a contract generator; that waits until TC-05 — Thanks @imjlk!
- [548c633](https://github.com/imjlk/idlekit/commit/548c6335a1151071ad464f4e617a8772d58555a2) Preserve first milestone, action, and committed prestige times when observation samples reach their retention cap, including across active and offline session segments. Older observations continue to use their retained samples. — Thanks @imjlk!
- [372d92a](https://github.com/imjlk/idlekit/commit/372d92a1609c718551da20ba9d7413ba7ad3f74b) Keep evaluate stages on one resolved run plan.
  
  - one compile feeds a fresh simulate, experience, and ltv instance
  - `--strategy` accepts a registered id and reaches all three stages
  - `--step` and `--fast` stay on simulate and ltv unless `--consistent-overrides` is set
  - the default engine remains `number`; `scenario.engine` is metadata
  - `breakInfinity` can be selected explicitly; `breakEternity` stays unsupported
  - amount goals use `parseMoney` on the amount path
  - strategy params stay legacy-raw unless validated mode is requested
  - `scenarioHash` stays the original scenario; `effectiveRunHash` omits time and absolute paths
  - `simulate` and `evaluate` no longer use the scenario path for the default seed, so a run without `--seed` gets a new seed and matches a copy in another directory
  - the default `evaluate` seed reads only the scenario, strategy, and engine, so a stage-only flag such as `--step` no longer changes the experience seed or digest; `--seed` still reaches every stage
  - `idlekit.resolved-run-configuration` is not registered with a contract generator; that waits until TC-05 — Thanks @imjlk!
- [4e0acc0](https://github.com/imjlk/idlekit/commit/4e0acc00b10f52db82284ffcdd93f1143f0d12ba) Stop online and offline runs on the economic horizon instead of stepping past it.
  
  - the last tick is `min(stepSec, time still inside duration)`
  - a duration or `until` that is already true completes before `maxSteps` is treated as a failure
  - `maxSteps` with a requested horizon returns `stop.reason: "budget"` and keeps the state
  - `maxSteps` alone still throws; that remains the guard for a loop with no horizon
  - offline no longer throws away a run whose planned steps exceed `maxSteps`
  - each tick copies `ctx` and sets `stepSec` to that tick's `dt`
  - action events are stamped at the start of the tick; money and milestone events are stamped after income
  - the trace keeps the first state and the final state without duplicating the final point
  - constant income is the only case treated as exact across different step sizes
  - runs whose duration was not a multiple of `stepSec` change, because the old overshoot was the bug
  - `stop` is in-memory only and is not added to the CLI simulate wire schema
  - `RunStop` is not registered with a contract generator; that waits until TC-05 — Thanks @imjlk!
- [13d77c9](https://github.com/imjlk/idlekit/commit/13d77c9258b42b93ab68265b30c62019994620b9) Refresh Zod, AJV, YAML, and Bun/Node types. Align the development and CI toolchain with Bun 1.4.2 and Node 26.11.1, update setup-bun and publishing npm, and use Bun executable shims for Windows compiler tooling. Keep the ttsc-compatible typia 14.0.6 pin. — Thanks @imjlk!
- [6873fba](https://github.com/imjlk/idlekit/commit/6873fba3d0e2fc3e9a5791eab7d65c99b70c6e36) Keep session wall time off the reward clock.
  
  - a capped or decayed absence does not start the next active block early
  - reports name wall elapsed, reward time, and active time separately
  - `state.t` still advances only by simulated reward seconds
  - offline actions default to `legacy-all`; `none` does not call `decide`
  - `allow` keeps listed action kinds and optional actors
  - an empty, negative, or overlapping offset schedule is rejected
  - `until`, or reaching every goal, stops later blocks
  - `maxSteps` is a per-block budget; a cut block is counted in `summary.budgetStops` and the session continues
  - `idlekit.session-clock` is not registered with a contract generator; that waits until TC-05 — Thanks @imjlk!
- [b870b1a](https://github.com/imjlk/idlekit/commit/b870b1a820374323991c3547eadef0dd74bbc86f) Pin development toolchain dependencies for the ttsc compatibility baseline.
  
  - pin `@idlekit/core` `typia` to `14.0.6`, the release that matches `@ttsc/graph@0.30.4`
  - simulation results and CLI flags are unchanged — Thanks @imjlk!
- [403f55f](https://github.com/imjlk/idlekit/commit/403f55f884e3c67210fe8b0b3e723201e28fdf2f) Close the recurring correctness gaps from the #156 review.
  
  - default seeds and `effectiveRunHash` come from one resolved run identity, so equivalent flags, paths, and save metadata give the same seed, run id, and digest
  - default run ids no longer read the scenario path; existing run ids and stage digests change, while no-flag default seeds stay the same
  - session observation caps, drop counts, and observer notifications cover the whole session; a session `until` reads a copy of the state
  - a shared snapshot strategy has one cursor owner across bindings; a resume that cannot restore its checkpoint throws `RunIsolationError`
  - durations are tick seconds instead of `end.t - start.t`, which rounds at a large start time
  - a non-finite or non-numeric `state.t`, a non-finite analytic ETA input, and an oversized or non-advancing prestige-cycle scan are rejected
  - growth refuses a cut trace and does not draw a segment across a non-finite point; a partial milestone report no longer reads a dropped key or a missing first milestone as unreached
  - simulate `totalElapsedSec` sums tick durations across online, offline, and newly saved resume segments; legacy saves retain their timestamp-offset fallback
  - action logs carry tick elapsed time across bounded logs and session segments, and ltv `timeToFirstUpgradeSec` uses it from the analysis start — Thanks @imjlk!
- [82383cc](https://github.com/imjlk/idlekit/commit/82383cc4e148c18a77c3c33ccb13b06cd516946c) Persist the most recent committed prestige reset time in simulation state metadata and restore the cooldown when resuming online or with offline catch-up. Include that anchor in the effective run identity. Older state files remain readable; files without a saved reset time cannot recover the earlier cooldown history. — Thanks @imjlk!
- [cdb504f](https://github.com/imjlk/idlekit/commit/cdb504fefdf0c03e7e3ce010d8997e8d32eddc30) Charge a bulk buy the current quote once instead of the single-action cost.
  
  - omitted `bulkSize` and size `1` still pay `Action.cost` once, then `apply` once
  - a larger integer size re-reads `Action.bulk` and pays that size's `BulkQuote.cost` once
  - `cost: null` stays free
  - missing, duplicate, non-integer, non-finite, negative, and wrong-unit quotes are rejected without paying or applying
  - planner and greedy still choose a size; they do not supply the amount that is charged
  - the linear CLI plugin prices a later buy from ownership so far, and LTV counts invalid-quote skips
  - runs that bought in bulk and paid only the unit price change, because that underpayment was the bug
  - affordability uses exact decimal order, including a huge exponent gap, and does not treat `cmp` or a rounded `toNumber` as exact
  - an engine whose text is not a bare decimal settles only when it implements `exactOrder`
  - greedy `maxAffordable` uses that same exact check — Thanks @imjlk!
- Updated dependencies: money@0.2.0


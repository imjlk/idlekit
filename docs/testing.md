# Testing Guide

Korean version: [testing_ko.md](./testing_ko.md)

Official support in v1: Bun `>=1.4.2` only. Node.js and browser runtimes are not part of the v1 compatibility contract.

## Performance budgets

`bench:sim:check` scores the short representative scenario with trace off. The mean and p95 are runtime samples. Compiler prepare is a separate phase and is not steps/sec. A gate failure needs enough repeats, a relative slowdown, and an absolute median floor. The comparison baseline is `examples/bench/perf-baseline.json`. A failure does not rewrite the baseline. The long corpus is `bench:sim:suite:check` on the scheduled workflow `.github/workflows/performance-corpus.yml`. `kpi:report` and `kpi:regress` stay the economic gate. See [Performance budgets](./performance-budget.md).

## Test runtime rules

- Use `bun:test` as the default test runner
- Prefer `packages/cli/src/testkit/bun.ts` for CLI test I/O
- Prefer Bun APIs over `node:` imports in `packages/*/src` runtime code and `tools/`
- Enforce the runtime rule with `bun run runtime:check`
- Treat Node.js/browser execution as outside the v1 support contract unless explicitly documented otherwise

## Compatibility fixtures

Compatibility fixtures live under `fixtures/compat/v1/`.

- add new fixtures for additive contract growth
- do not rewrite existing fixtures unless you are intentionally revisiting compatibility policy
- run `bun run compat:check` after adding or updating fixtures

## Simulation conformance

`packages/core/src/testkit/conformance.ts` and `packages/money/src/testkit/compareAmounts.ts` are test-only. Package barrels do not export them, and production builds exclude `src/testkit`.

The test seed drives case generation. `gameSeedForCase` derives the game RNG seed from that test seed without consuming the generator. Reports store `conformanceGeneratorVersion` (`1`), both seeds, engine, model, strategy, and tick schedule. A failure shrinks toward a smaller value and can be replayed from `fixtures/conformance/shrink-gap.json`.

Graph does not see the JSON fixture, the workflow file, or the package script string. Those are unobserved dynamic edges. Query `runScenario`, `conformanceGeneratorVersion`, and `compareAmounts` in source before editing the helpers.

`bun run test:conformance:negative` stays out of `test:conformance` until its `transform-present` step is stable.

## Research Tower consumer regression

`bun run install:smoke` also runs `tools/fixtures/consumers/research-tower-smoke.ts` against the installed tarballs. The committed [Tower fixture](../fixtures/regressions/research-tower.json) records six cases from `imjlk/mpgd-games` at the commit and reference SDK version in its `source` metadata: dreamcatcher, owl, extended cap, Silva return, manual production, and `1e400` mana. Two active sessions and two absences check exact packed wallet/prestige/game state, reward and wall clocks, credit caps, lost time, once-per-return settlement and input preservation. Reconstruction of the recorded decimal reward allows relative error up to `1e-12`; the final packed state must match exactly. The `1e400` mana case earns zero reward in both absences, so it is a round-trip check that a wallet beyond Number's range survives packing, sessions, and settlement unchanged; it does not exercise reward arithmetic at that magnitude. Synthetic complete-install cohort rows from the game's converter check the denominator, D1/D7 calibration, unobserved retention/revenue preservation and review-required refusal.

These are recorded game/SDK boundary contracts. Online game decisions and settlement results are replayed, so the fixture does not continuously validate newer game formulas. No game checkout or private path is needed in CI. To refresh from a clean game checkout, run `bun tools/capture-tower-regression.ts <mpgd-games-checkout>` at the IdleKit root, inspect the source commit and changed expectations, then run `bun run install:smoke`. The generator checks live `settleAbsence` against the game's installed SDK adapter before writing. It never installs or modifies the game checkout.

`packages/cli/src/commands/nonfinite-money.test.ts` exercises actual compare/ETA/tune commands with an overflowing plugin: Number must fail, finite breakInfinity `1e400` must succeed, and an unreachable ETA remains valid. `big-number-engines.test.ts` separately checks artifact replay with the selected engine.

## Integration matrix

`examples/analysis/integration-matrix.json` is the PR-20 hand fixture. Seed label is `19`. `packages/core/src/sim/integrationMatrix.ts` computes constant-income, session-budget, quoted-bulk, and reset-carry answers without calling the simulator. The off-grid horizon is the declared `checkPartialFinalTick` relation in `packages/core/src/testkit/conformance.ts`, which the seed corpus also runs. `packages/core/src/sim/integrationMatrix.test.ts` runs Number and breakInfinity, a stateful scripted cursor, event log off/capped/full, recorded offline policy against the same fixed-step total, an unreached goal, and the unsupported `breakEternity` placeholder. Flow diagnosis, guarded analytic advance, the Jev judge, and the explicit worker pool are included optional capabilities. They are not the default command path, and no `idk` command reaches the worker pool yet. They are optional at run time, not optional in the release check: `tools/publish-gate.ts` runs the repository-wide `typecheck`, `test`, and `build`, which include their sources and tests, so a failure in any of them blocks publication. `createBreakEternityEngine` stays an unimplemented placeholder. Orbital Foundry and the tutorials stay the worked examples. CI `bun run test` already includes this file. The parallel Linux CI jobs (`changesets`, `checks`, `typecheck`, `test`, `build`) also run changeset validation, the `tools` tests (`tools/conformance.negative.test.ts` runs inside `evidence:check` instead), toolchain smoke, typecheck, contracts, doctor completions, runtime, conformance, build, release dry-run, `bench:sim:check`, templates, install smoke, readme smoke, compat, public, replay, `kpi:report`, and `kpi:regress`. `bench:sim:suite:check`, `tune:regress`, `review:smoke`, and full `docs:verify` stay outside those jobs. `bench:sim:suite:check` stays on `.github/workflows/performance-corpus.yml`. A fast wrong total is not a pass: `bench:sim` compares every run's `endMoney` with [examples/bench/end-money.json](../examples/bench/end-money.json), and under `--assert` a mismatch or an unrecorded scenario fails. This change does not publish to npm.

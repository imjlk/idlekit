# Toolchain pins

Korean version: [toolchain_ko.md](./toolchain_ko.md)

`TC-01` pins the development compiler host and does not switch package check or emit scripts off `tsc`. `TC-02` makes that switch. The product runtime stays Bun. Node and Go here are launcher and native-plugin hosts, not supported product runtimes.

## Pins

| Package | Pin | Why this one |
|---|---|---|
| `ttsc`, `@ttsc/lint`, `@ttsc/evidence`, `@ttsc/graph`, `@ttsc/unplugin` | `0.41.2` | One release line compatible with Graph and unplugin peers. |
| `typescript` | `7.1.2` | npm `typescript` package used by tooling and reported by `ttsc version`. Installing it does not turn `ttsc` back into TypeScript 5 `tsc`. |
| `typia` | `15.7.0` | Inside `@ttsc/graph@0.41.2`'s `typia@^15.7.0` range. typia `15.7` peers on `ttsc@>=0.41.0`. Also the core runtime dependency. |
| Bun | `1.4.5` | Root `packageManager`. CI workflows use the same pin. Development pin only: the published packages still declare `engines.bun` `>=1.4.2`. `1.4.4` and later drop the `directory mismatch` stderr noise described below. |
| Node launcher | `>=22.15.0` | `ttsc@0.41.2` `engines.node`. CI smoke uses `26.11.1`. |
| Publish Node | `26.11.1` | Release workflow. Same Node as CI, because `publish:gate` and package prepack run ttsc. |

`fixtures/toolchain/baseline.json` is the read-only `265c6ed` snapshot (`typescript` `^5.8.3`, typia `^9.7.2`, CI Bun `1.3.9`, no ttsc). `fixtures/toolchain/pins.json` is the pin this change checks. A failed `ttsc` install is not retried with `tsc` or `tsx`.

There is no root `tsconfig.json`. A root project would auto-attach `@ttsc/lint`, and that config is `TC-03`. Package directories carry `bunfig.toml` with `@ttsc/unplugin/bun-register` for both runtime and `bun test`. Preload follows the process cwd and does not walk upward, so a fixture `bunfig.toml` stays isolated. Root execution of a package source file passes `--preload @ttsc/unplugin/bun-register`. The CLI testkit and doctor’s source re-entry still pass that preload when the entry is TypeScript and the cwd is the repo root. `@idlekit/cli`'s `test` script bundles the CLI once with `ttsc` into `packages/cli/.test-bundle/` and sets `IDLEKIT_CLI_ENTRY`, so the suite runs that JavaScript instead of building a new program on every command. Direct `bun test` of a TypeScript entry still pays for the transform. The package timeout stays `90000`, and the multi-command cases still allow 180s. The script runs test files with `bun test --parallel`, one isolated worker per CPU core, and reads `packages/cli/test-timings.json` so the slowest files start first. Refresh that file with `--update-timings` when files are added or their cost changes a lot; a stale or missing entry only changes the start order. Most of the suite's time is simulation work inside the spawned CLI, not process startup (about 80 ms of each run), so the files run side by side instead of moving commands in process. The long `effectiveRunHash` cases are split across four `effective-run-hash*.test.ts` files so no single file holds the run back. `replay:verify`, `kpi:report`, and `docs:verify` run `packages/cli/dist/main.js` when `IDLEKIT_CLI_DIST=1` and that file exists. Otherwise they reuse `.test-bundle/main.js`, building it on first use. The bundled process points `--config` at `tools/bundled-cli-bunfig.toml` so the package preload does not rebuild the program. `tools/ttsx-under-node` remains the Node launcher for `lint.config.ts` evaluation. Product runtime stays Bun.

Gunshi handles CLI dispatch, nested commands, help, completion, and typo suggestions. Wizards use Clack; review commands are report aliases defaulting to Markdown. Bunli, OpenTUI, React, image previews, and their overrides have been removed.

`typia.validate<T>()` with an unresolved `T` is a `ttsc` error (`non-specified generic argument`). `typiaStandardSchema<T>()` is deprecated and throws `TypiaTransformMissingError`. Call `typia.createValidate<Concrete>()` and pass that function to `standardSchemaFromValidate()`. `ConcreteQuota`, `validateConcreteQuota`, and `concreteQuotaSchema` are the concrete probe. Emitted JS still imports `typia`, so `@idlekit/core` keeps `typia` as a runtime dependency. Published packages do not depend on `ttsc` or `@ttsc/*`. Workspace `bun` exports point at `src/index.ts`; `prepack` rewrites money and core `types` and `bun` to `dist` and `postpack` restores them. `npm pack` runs the manifest tool from the repo root so the package preload does not transform `tools/`.

## Bun `directory mismatch` noise

Under Bun `1.4.2`, the first transformed import of a package process often printed this to stderr while the command still succeeded:

```text
Internal error: directory mismatch for directory "<repo>/packages/core/tsconfig.json", fd 3. You don't need to do anything, but this indicates a bug.
```

Cause: when `@ttsc/unplugin/bun-register` sets up the typia plugin, ttsc (`lib/plugin/internal/load/loadProjectPlugins.js`) evaluates the plugin descriptor in a child process started with `process.execPath`, which is Bun here, and passes `--tsconfig-override=<package tsconfig>`. Bun `1.4.2` prints that internal error for any `--tsconfig-override` value, even though the override itself still applies. The child's stderr is forwarded, so the line shows up in `bun test`, `bun run`, and the CLI testkit output. ttsc `0.36.2` still passes the flag. idlekit code does not cause it, and published packages run without the preload, so users of the npm packages never see it.

Minimal reproduction without idlekit or ttsc:

```sh
mkdir repro && cd repro
echo '{}' > tsconfig.json
echo 'console.log("hi")' > x.ts
bun --tsconfig-override=./tsconfig.json x.ts   # 1.4.2: prints hi, then the internal error
```

Checked on 2026-11-04 on Linux x64: Bun `1.4.2` printed the line on every run, while `1.4.3` and `1.4.4` print only `hi`. Under `1.4.4`, `bun src/main.ts --version` in `packages/cli` is clean as well, and `bunx @idlekit/cli@0.7.0 --version` is clean even on `1.4.2`. The upstream report, [oven-sh/bun#22023](https://github.com/oven-sh/bun/issues/22023), was still open on that date. The development pin has stayed at `1.4.4` or later since then. The supported runtime floor stays `>=1.4.2`, where the line is harmless. The conformance runner still does not treat the line as a failed transform.

## Evidence scope

Evidence and the inventory catch drift by an author who is not trying to fool them: a deleted citation, a renamed export, a test that is no longer registered or no longer runs, a mislabeled requirement ID, a shrunken baseline, a disabled rule. Honest code that the gate rejects is a bug in the gate.

They are not a sandbox for test code written to deceive the gate. A test runs with the developer's rights. It can evaluate code through `node:vm` or `Reflect`, start a detached process, or rewrite its own reporter output. Code review of the test source covers that case. The source lock stays as a best-effort guard, not a security boundary. A finding that needs adversarial test code is out of scope for `evidence:check`.


2026-12-21 — ttsc and its four plugins now use `0.41.2`. TypeScript `7.1.2` satisfies the compiler peer requirement of `>=7.1.0`. Graph and the core runtime use typia `15.7.0`.

2026-12-13 — The compiler and its lint, Evidence, Graph and bundler plugins use `0.40.1`. Graph requires `typia@^15.6.0`, so the CLI tools and core runtime now share `typia@15.6.0`. The Bun and TypeScript pins stay at `1.4.5` and `7.0.2`.

2026-12-06 update: the development Bun pin moves from `1.4.4` to `1.4.5`, a security release. ttsc and its plugins move from `0.34.3` to `0.39.2`, and typia and the transitive `@typia/*` packages move from `15.2.2` to `15.5.0`; typia `15.5` peers on `ttsc@>=0.38.0`. TypeScript stays `7.0.2`. The bundled Go is `go1.27.4` on darwin/arm64. Bun `1.4.5` still has no `node:module.registerHooks`, so `tools/ttsx-under-node` stays. `engines.bun` stays `>=1.4.2`. Regenerated contracts change only the recorded typia version and source hashes. The schema bodies are byte-identical. `examples/bench/perf-baseline.json` gains a Linux x64 Bun `1.4.5` entry taken from the CI run of this change.

2026-11-04 update: the development Bun pin moves from `1.4.2` to `1.4.4` to drop the `directory mismatch` stderr line. `engines.bun` stays `>=1.4.2`. `bench:sim:check` compares baselines only on the same Bun version, so `examples/bench/perf-baseline.json` gains a Linux x64 Bun `1.4.4` entry. The macOS arm64 entry is still Bun `1.4.2`; refresh it with `bun run bench:sim:baseline` on that host.

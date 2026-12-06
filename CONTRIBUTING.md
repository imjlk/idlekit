# Contributing

Thank you for contributing to `idlekit`.

## Evidence

Do not `@evidenceExclude` a core requirement to turn `bun run evidence:check` green. Planned work stays in `docs/requirements/planned/` until its PR adds a host and a test. Shrinking `docs/requirements/coverage-baseline.json` needs an approval file under `docs/requirements/approvals/`.

A test that carries `@evidence` must be an exported function and must be registered with `it(name, fn)` or `test(name, fn)`. Inventory reads the bun test reporter. Evidence does not decide whether the assertion is true.

`@ttsc/evidence` is registered in `lint.config.ts` as a `@ttsc/lint` contributor. Do not add it to `compilerOptions.plugins`. `@evidenceReview` fingerprints come from the `ttsc` diagnostic after re-reading the cited target. Do not invent them.

The gate catches drift by an honest author. It is not a sandbox for test code written to deceive it; review of the test source covers that. See [Evidence scope](docs/toolchain.md#evidence-scope).

## Pull request rules

- keep changes small and decision-complete
- update tests and docs together with behavior changes
- add a Sampo changeset for user-facing package changes ([.sampo/README.md](./.sampo/README.md))
- follow the v1 policy: avoid breaking changes

## Docs policy

- English files are canonical
- Korean translations use the `_ko.md` suffix
- keep relative links valid for GitHub browsing

# Source audit at 265c6ed

Korean version: [source-audit_ko.md](./source-audit_ko.md)

## Risks that still need a runtime fixture

- Bulk size greater than 1 against an action whose `bulk()` quote differs from `cost()`.
- Horizon `10` with `stepSec` `6` is the `PR-02` fixture. A goal that becomes true on the same step as `maxSteps` still needs a fixture when `until` and the budget meet on one tick.
- An amount and a rate that do not fit in `number` while their ratio does.
- Slow and fast exponential series that `classify` currently labels differently.
- `idk evaluate --strategy` compared with the experience stage of the same command. `PR-07` covers that with `keepsResolvedRunConfiguration`.

Do not freeze the current numbers into a new golden file as the expected correct result.

## Host baseline

There is no root `tsconfig.json`. Package configs extend `tsconfig.base.json`.

## Outside this track

- Implementing `breakEternity`.
- Sobol or Morris global sensitivity, and a worker pool (`DX-05` only if selected later).
- A general production-network runtime. `PR-15` is observation and diagnosis.
- Treating simulation progress as business revenue or retention.
- Node or browser as a supported product runtime.
- Publishing to npm from this planning change.

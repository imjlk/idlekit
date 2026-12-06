---
npm/@idlekit/core: minor
npm/@idlekit/cli: minor
---

`idk telemetry drift` now applies a Holm family-wise correction over every checked cohort and day (`--alpha`, reported with each finding's adjusted alpha), and `--variant <id>` checks a treatment against its own scenario; core adds `detectBatchRetentionDrift`. Experiment enrollment rounds up to whole weeks, readout advice carries the adjusted `--alpha`, and `assignExperimentGroup` rejects empty or duplicate group ids.

`telemetry patch` validates `--seed` as a uint32, lets `--strategy` replace an unregistered authored strategy, and records the plugin digest. Batch CSV keeps quoted values literal and rejects stray quotes, batch validation reports observation errors alongside field errors, `deepClonePreservingPrototype` keeps external Map keys, copies typed arrays and buffers, and offers a `DEEP_CLONE` hook (with `register` for cycles) for `#private` fields. Drift p-values use an exact binomial test, and session segments are labeled by the wall day they start.

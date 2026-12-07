---
npm/@idlekit/core: patch
npm/@idlekit/cli: patch
---

Charts and reports read more carefully. Compare JSON now marks metrics measured under mismatched conditions as `undetermined`, as the Markdown report and chart do, and keeps the raw ranking in `detail.measuredBetter`; single-seed A/B hints ask for more seeds instead of recommending a side. Until-only runs keep a bounded chart trace, chart SVGs drop XML-invalid characters and non-finite times, `log10Delta` is null unless both sides are positive, zero net worth is no longer reported as an overflow, experiment tables show `n/a` for Pareto without objectives, preformatted Markdown follows the decimal display policy, and the tycoon preset's bank line now fits under the gold cap.

Chart SVGs derive their title and description ids from the chart content, so two charts inlined in one page keep their own accessible names, and the compare progression panel draws the same series for both sides. `createChartData` rejects a missing body for its kind. `simulate` checks chart paths before writing `--state-out`, and experiment hints no longer recommend a lever from a probe that violates a constraint.

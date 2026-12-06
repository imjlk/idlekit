---
npm/@idlekit/core: patch
npm/@idlekit/cli: patch
---

Charts and reports read more carefully. Compare JSON now marks metrics measured under mismatched conditions as `undetermined`, as the Markdown report and chart do, and keeps the raw ranking in `detail.measuredBetter`; single-seed A/B hints ask for more seeds instead of recommending a side. Until-only runs keep a bounded chart trace, chart SVGs drop XML-invalid characters and non-finite times, `log10Delta` is null unless both sides are positive, zero net worth is no longer reported as an overflow, experiment tables show `n/a` for Pareto without objectives, preformatted Markdown follows the decimal display policy, and the tycoon preset's bank line now fits under the gold cap.

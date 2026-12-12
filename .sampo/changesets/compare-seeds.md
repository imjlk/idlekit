---
npm/@idlekit/core: minor
npm/@idlekit/cli: minor
---

`idk compare --seeds <n>` (and `idk review compare --seeds <n>`) runs A and B on `n` distinct paired seeds and ranks each metric by its seed wins. Comparisons discard simulation traces between trials, and reported intervals preserve which side of one half each bound falls on. Ties drop out, and B's share of the remaining seeds gets an exact 95% interval: `better` is `a` or `b` only when the interval excludes one half, `tie` when every seed ties, and `inconclusive` otherwise. Trial seeds derive from `--seed`, so each trial reproduces with `--seed <trial seed>`. The JSON adds `seeds` with the wins, interval, ranges, and trials, and Markdown adds seed columns and seed-aware decision hints. Single-seed compare hints now point to `--seeds`. Core adds `binomialProportionInterval` and `seedComparisonVerdict`.

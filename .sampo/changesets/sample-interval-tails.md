---
npm/@idlekit/core: patch
---

Fix confidence intervals in `summarizeSamples` and `quantileInterval`. Median intervals now include exact binomial cutoffs on small samples. Very high confidence levels preserve both quantile bounds and no longer make the mean interval throw.

---
npm/@idlekit/core: patch
npm/@idlekit/cli: minor
---

Fix analysis and model correctness: Sobol first-order indices are centered, quantile intervals use exact binomial ranks, the expected stochastic factor follows the tick schedule, a grid search refuses a budget that would pin parameters, overflowing bulk quotes are dropped instead of aborting a Number-engine run, locked production-chain recipes stay out of the steady-state flow, build quotes boost only primary outputs, kept prestige levels no longer count toward the next gain, capped balances read at most their cap, `prestige-cycle` counts only an applicable pending reset, and the no-reset baseline reaches its horizon. `idk optimize`, `idk sensitivity`, and `idk reset-policy` accept `--engine`, and `idk optimize` evaluates its baseline when a tuned parameter uses its model default.

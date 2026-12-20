---
npm/@idlekit/core: minor
npm/@idlekit/cli: minor
---

Add built-in `stage-combat` model (deterministic sector/wave progression, boss timer check, and Soft Rewind), bottom-up SKU catalog & exact Markov/DP gacha pity LTV evaluator (`evaluateSkuCatalog`, `evaluateGachaPity`, `idk ltv --sku-catalog`), fix `prestige-cycle` so 0-reset intervals below `minRunSec` do not silently win when valid resetting intervals exist, and add `idk export engine --target ts` with optional `--tables` and `--ts-name`.

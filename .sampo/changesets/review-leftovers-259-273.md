---
npm/@idlekit/core: patch
---

Fix built-in model edge cases: `> 0` amounts such as `"1e-400"` validate from their digits (the Number engine refuses them with `BuiltinModelRangeError`), prestige points floor without the fixed 1e-9 tolerance and a `log10` gain past `Number.MAX_VALUE` no longer overflows, soft caps and near-1 geometric prices keep precision, recipe ordering ignores zero inputs and no longer recurses, `analyzeProductionChain` refuses non-finite amounts, the published amount pattern accepts padding the runtime trims, and `ModelRegistry.list()` (and `idk models list`) shows each replaced `id@version` once.

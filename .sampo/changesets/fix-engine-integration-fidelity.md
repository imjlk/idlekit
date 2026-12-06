---
npm/@idlekit/cli: patch
npm/@idlekit/core: patch
---

Engine export and import now keep a scenario's results: a scenario without a strategy imports without one, the level table's income is priced once before prestige, unread sections such as `sim`, `constraints` and `design` survive the round trip, and an overflowing level table keeps its finite rows with a note. `idk validate` now rejects initial amounts such as `1K` that `simulate` cannot read.

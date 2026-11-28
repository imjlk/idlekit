---
npm/@idlekit/core: minor
npm/@idlekit/cli: minor
---

Expose the next scheduled active block during offline preparation and support a fresh offline preparation callback for each Monte Carlo session draw.

Report the number of days with simulated play in the session summary and the CLI experience report. Repeated visits, midnight crossings, early stops and step budgets are accounted for.

Add `advanceTimedWork` for model-owned jobs that charge on start and pay on completion. Accrual is split at each deadline, including follow-up work inside a coarse tick.

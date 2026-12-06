---
npm/@idlekit/cli: patch
---

`idk ltv --format md` and `idk simulate --format md` now print readable reports instead of `[object Object]` cells or a bare JSON block, and `ltv --format csv` writes flat columns. LTV columns say "net of CPI". `idk validate` checks every file argument, `idk init scenario --name` says which file it wrote and prints next steps without a terminal, and `idk doctor` reports a missing shell completions block as a warning instead of failing.

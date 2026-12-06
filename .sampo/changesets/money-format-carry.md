---
npm/@idlekit/money: patch
---

`formatMoney` now rounds the decimal value half away from zero before choosing a suffix, so `950` with 1 digit prints `1aa` (not `0.9aa`) and the Number and break_infinity engines print the same text. Both engines now reject the same corrupt strings in `from` (such as `0x10` or `1abc`) and order `NaN` in `cmp` the same way: equal to itself and above every other value.

# `stage-combat` model

Korean version: [stage-combat_ko.md](./stage-combat_ko.md)

`stage-combat@1` combines the built-in `exponential` generator economy with deterministic sector/wave combat, boss timer gates, and Soft Rewind.

Params schema: [stage-combat.params.v1.schema.json](../schemas/models/stage-combat.params.v1.schema.json)

## Parameters

- `economy`: `exponential` generator parameters (`idleIncome`, `baseIncome`, `growthRate`, `costBase`, `costGrowth`, `maxLevel`, `softCap`, `stochastic`).
- `dps`: `{ base, perLevelGrowth }`. Effective DPS is `dps.base * dps.perLevelGrowth^level * tierMultiplier * prestige.multiplier`.
- `sector`:
  - `wavesPerSector`: integer waves per sector (default `10`).
  - `enemyHpBase`, `enemyHpGrowth`: wave HP curve `enemyHpBase * enemyHpGrowth^globalWaveIndex`.
  - `rewardBase`, `rewardGrowth`: wave clear reward curve credited to the wallet (scaled by `prestige.multiplier`).
  - `boss`: `{ wave, hpMultiplier, timerSec }` (must satisfy `boss.wave <= wavesPerSector`).
  - `onBossFail`: `{ kind: "soft-rewind", toWave }` (on boss timer expiry, rewinds to `toWave` within the current sector).
- `tierMultiplier`: optional positive DPS multiplier (default `1`).

## State variables (`vars`)

- `level`, `sector`, `wave`, `enemyHpRemaining`, `bossTimerRemaining`, `bossFails`, `rewinds`, `sectorsCleared`, `wavesCleared`.

Node.js and browser runtimes are not part of the v1 compatibility contract.

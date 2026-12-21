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
- `tierMultiplier`: optional positive base DPS multiplier (default `1`).
- `tierMultipliers`: optional array of `{ minLevel, multiplier }` step multipliers applied on top of `tierMultiplier` using the highest reached `minLevel` against total level (`level + sum(moduleLevels)`).
- `modules`: optional array of independent ship/unit upgrade modules `{ id, name?, costBase, costGrowth, dpsBase, dpsGrowth, maxLevel?, unlockSector? }`. Each module exposes its own `buy.<moduleId>` action, gates upgrades behind `unlockSector`, adds `dpsBase * dpsGrowth^(moduleLevel - 1)` to raw DPS when upgraded, and counts toward net worth / prestige run worth.
- `prestige`: optional prestige rules block (`requirement`, `formula`, `multiplierPerPoint`, `multiplierMode`, `minRunSec`, `minGain`, `starterCash`, `keepLevels`). When omitted, no reset action is exposed; when provided, `stage-combat` exposes `prestige.reset` (kind `prestige`) and `Model.prestige`, resetting run wallet, level (above `keepLevels`), and combat progression (`sector`, `wave`, `bossFails`, `rewinds`, `sectorsCleared`, `wavesCleared`) while accumulating prestige points and scaling DPS/rewards by `prestige.multiplier`.

## State variables (`vars`)

- `level`, `sector`, `wave`, `enemyHpRemaining`, `bossTimerRemaining`, `bossFails`, `rewinds`, `sectorsCleared`, `wavesCleared`, `runStartT`, `keptLevels`, `moduleLevels`.

Node.js and browser runtimes are not part of the v1 compatibility contract.

## Check a long step

Run the [one-hour scenario](../../examples/stage-combat/hour.json) from the repository root.

```sh
idk simulate examples/stage-combat/hour.json --format json
idk simulate examples/stage-combat/hour.json --step 60 --format json
```

Both runs produce `"14400"` in `endMoney`. Each enemy has one HP, each clear awards one coin and DPS stays at four. Identical full sectors can be processed together. If a step needs more than 10,000 individual transitions or 100,000 sector milestones, reduce `--step`. The simulator rejects an unfinished step and unsafe integer counters.

A failed boss returns to an earlier wave. If the boss is wave one, the only valid destination is wave one.

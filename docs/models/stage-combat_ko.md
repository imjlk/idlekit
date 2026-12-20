# `stage-combat` 모델

English version: [stage-combat.md](./stage-combat.md)

`stage-combat@1`은 빌트인 `exponential` 생산기 경제에 결정적 섹터·웨이브 전투, 보스 제한시간 게이트, Soft Rewind를 결합한 모델이다.

params 스키마: [stage-combat.params.v1.schema.json](../schemas/models/stage-combat.params.v1.schema.json)

## 파라미터

- `economy`: `exponential` 생산기 파라미터(`idleIncome`, `baseIncome`, `growthRate`, `costBase`, `costGrowth`, `maxLevel`, `softCap`, `stochastic`).
- `dps`: `{ base, perLevelGrowth }`. 실효 DPS는 `dps.base * dps.perLevelGrowth^level * tierMultiplier * prestige.multiplier`이다.
- `sector`:
  - `wavesPerSector`: 섹터당 웨이브 수(기본 `10`).
  - `enemyHpBase`, `enemyHpGrowth`: 웨이브 HP 곡선 `enemyHpBase * enemyHpGrowth^globalWaveIndex`.
  - `rewardBase`, `rewardGrowth`: 웨이브 격파 시 지갑에 지급되는 보상 곡선(`prestige.multiplier` 반영).
  - `boss`: `{ wave, hpMultiplier, timerSec }` (`boss.wave <= wavesPerSector` 필수).
  - `onBossFail`: `{ kind: "soft-rewind", toWave }` (보스 타이머 초과 시 현재 섹터의 `toWave`로 되감기).
- `tierMultiplier`: 선택적 양수 DPS 배율(기본 `1`).

## 상태 변수(`vars`)

- `level`, `sector`, `wave`, `enemyHpRemaining`, `bossTimerRemaining`, `bossFails`, `rewinds`, `sectorsCleared`, `wavesCleared`.

Node.js and browser runtimes are not part of the v1 compatibility contract.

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
- `tierMultiplier`: 선택적 양수 기본 DPS 배율(기본 `1`).
- `tierMultipliers`: 선택적 `{ minLevel, multiplier }` 단계 배율 배열. 총 레벨(`level + sum(moduleLevels)`)이 도달한 가장 높은 `minLevel`의 배율을 `tierMultiplier`에 곱한다.
- `modules`: 선택적 독립 업그레이드 모듈 배열(`{ id, name?, costBase, costGrowth, dpsBase, dpsGrowth, maxLevel?, unlockSector? }`). 각 모듈은 `buy.<moduleId>` 액션을 노출하고 `unlockSector` 이후 업그레이드할 수 있으며, 1레벨 이상일 때 `dpsBase * dpsGrowth^(moduleLevel - 1)`를 기본 DPS에 가산하고 순자산·프레스티지 기준 가치에 반영된다.
- `prestige`: 선택적 프레스티지 규칙 블록(`requirement`, `formula`, `multiplierPerPoint`, `multiplierMode`, `minRunSec`, `minGain`, `starterCash`, `keepLevels`). 생략하면 리셋 액션이 노출되지 않으며, 설정하면 `prestige.reset`(kind `prestige`)과 `Model.prestige`를 노출해 리셋 시 지갑·레벨(`keepLevels` 초과분)·전투 상태(`sector`, `wave`, `bossFails`, `rewinds`, `sectorsCleared`, `wavesCleared`)를 초기화하고 누적 프레스티지 포인트와 `prestige.multiplier`를 DPS 및 보상에 반영한다.

## 상태 변수(`vars`)

- `level`, `sector`, `wave`, `enemyHpRemaining`, `bossTimerRemaining`, `bossFails`, `rewinds`, `sectorsCleared`, `wavesCleared`, `runStartT`, `keptLevels`, `moduleLevels`.

Node.js and browser runtimes are not part of the v1 compatibility contract.

## 긴 계산 간격 검증

저장소 루트에서 [한 시간 전투 예제](../../examples/stage-combat/hour.json)를 실행한다.

```sh
idk simulate examples/stage-combat/hour.json --format json
idk simulate examples/stage-combat/hour.json --step 60 --format json
```

두 실행 모두 `endMoney`가 `"14400"`이다. 적의 체력과 보상은 각각 1이고 초당 피해량은 4다. 조건이 같은 섹터는 한꺼번에 계산한다. 한 단계에 개별 전환이 10,000회 또는 섹터 마일스톤이 100,000개를 넘으면 `--step`을 줄인다. 미처리 시간이 남거나 카운터가 안전한 정수 범위를 벗어나면 계산을 중단하고 오류를 알린다.

보스전 실패 시 이전 웨이브로 돌아간다. 1번 웨이브가 보스일 때는 1번만 다시 시도할 수 있다.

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

## 긴 계산 간격 검증

저장소 루트에서 [한 시간 전투 예제](../../examples/stage-combat/hour.json)를 실행한다.

```sh
idk simulate examples/stage-combat/hour.json --format json
idk simulate examples/stage-combat/hour.json --step 60 --format json
```

두 실행 모두 `endMoney`가 `"14400"`이다. 적의 체력과 보상은 각각 1이고 초당 피해량은 4다. 조건이 같은 섹터는 한꺼번에 계산한다. 한 단계에 개별 전환이 10,000회 또는 섹터 마일스톤이 100,000개를 넘으면 `--step`을 줄인다. 미처리 시간이 남거나 카운터가 안전한 정수 범위를 벗어나면 계산을 중단하고 오류를 알린다.

보스전 실패 시 이전 웨이브로 돌아간다. 1번 웨이브가 보스일 때는 1번만 다시 시도할 수 있다.

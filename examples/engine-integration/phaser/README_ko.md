# Phaser 4 / TypeScript engine-params 예제

영문 원문: [README.md](./README.md)

이 예제는 Phaser 4 / TypeScript 게임이 `idlekit.engine-params` export를 런타임 경제 코드에 연결하는 방법을 보여 준다. 스켈레톤 업그레이드 비용, SOUL 생산, CORE(시간 되돌리기 프레스티지) 배율과 리셋 조건, 층/웨이브 스케일링, HUD 텍스트를 다룬다. [labyrinth-defense 레퍼런스 시나리오](../../genres/labyrinth-defense-v1.json)를 쓴다.

코드에는 idlekit import도 Phaser import도 없다. idlekit에는 Phaser가 설치되어 있지 않으므로, 씬 브리지는 `Phaser.Scene`과 `Phaser.GameObjects.Text`가 만족하는 작은 구조적 타입(`SceneLike`, `HudTextLike`)에만 기댄다.

## 파일

| 경로 | 용도 |
| --- | --- |
| `labyrinth.engine-params.json` | `idk export engine ../../genres/labyrinth-defense-v1.json --target generic` 출력 |
| `labyrinth-economy-adapter.ts` | export의 `parameters` 목록을 타입이 있는 설정으로 읽고 `prestige@1` 공식을 일반 숫자로 재현한다 |
| `scene-bridge-example.ts` | `LabyrinthEconomyBridge`: 런 상태, `update(time, delta)` 수입 틱, 스켈레톤 구매, 시간 되돌리기, HUD 줄 |
| `index.ts` | 두 파일을 다시 export하고 headless 데모 루프를 실행한다 |
| `labyrinth-economy-adapter.test.ts` | 어댑터를 시나리오 값과 모델 공식에 대조한다 |

## export 다시 만들기

저장소 루트에서:

```bash
bun run idk export engine examples/genres/labyrinth-defense-v1.json --target generic \
  --out examples/engine-integration/phaser/labyrinth.engine-params.json
```

CLI에는 `export-params` 명령이 없다. `export engine --target generic`이 `idlekit.engine-params` 형식을 쓴다. `prestige@1`은 파라미터를 선언대로 export하고 레벨 테이블을 만들지 않으므로, 어댑터가 곡선을 직접 계산한다.

## 실행

```bash
bun examples/engine-integration/phaser/index.ts
bun test examples/engine-integration/phaser
```

데모는 Phaser 씬 루프를 대신한다. 100ms마다 수입을 더하고, 살 수 있으면 스켈레톤 레벨을 사고, 시간 되돌리기가 열리면 실행하며, 시뮬레이션 1분마다 HUD를 출력한다. 첫 시간 되돌리기는 10분에 일어나고 CORE 16(x3.56)을 준다.

## Phaser 4 씬에서 쓰기

`labyrinth-economy-adapter.ts`, `scene-bridge-example.ts`, `labyrinth.engine-params.json`을 게임으로 복사한 뒤:

```ts
import Phaser from "phaser";
import params from "./labyrinth.engine-params.json";
import { LabyrinthEconomyBridge } from "./scene-bridge-example";

export class LabyrinthScene extends Phaser.Scene {
  private economy = new LabyrinthEconomyBridge(params);
  private hud!: Phaser.GameObjects.Text;

  override create(): void {
    this.hud = this.add.text(16, 16, "");
  }

  override update(time: number, delta: number): void {
    this.economy.update(time, delta); // delta는 밀리초 단위
    this.economy.renderHud(this.hud);
  }

  onSummonPressed(): void {
    this.economy.buySkeleton();
  }

  onTimeRewindPressed(): void {
    this.economy.timeRewind();
  }
}
```

## 어댑터가 계산하는 것

| 헬퍼 | 공식 |
| --- | --- |
| `skeletonCost(config, owned)` | `costBase * costGrowth^owned` |
| `skeletonBulkCost(config, owned, count)` | 다음 `count`개 레벨 가격의 합 |
| `productionPerSec(config, level)` | `idleIncome + baseIncome * (growthRate^level - 1) / (growthRate - 1)`, `startsAt` 위에서는 `pow` 소프트캡으로 압축 |
| `coreMultiplier(config, points)` | `1 + multiplierPerPoint * points`(`additive`) |
| `soulPerSec(config, level, points)` | `productionPerSec * coreMultiplier`. 시드 고정 치명타, 드롭, 성전 웨이브는 포함하지 않는다 |
| `coreGainFor(config, runWorth)` | `floor(scale * (runWorth / requirement)^exponent)`, requirement 아래에서는 0 |
| `previewTimeRewind(config, state)` | 런이 `minRunSec` 이상 지속되고 획득량이 `minGain` 이상이면 준비됨. 런 순자산은 지갑과 마지막 되돌리기 이후 산 레벨 가격의 합 |
| `applyTimeRewind(config, state)` | `starterCash`로 되돌리고 `keepLevels`를 남기며 획득한 CORE를 더한다 |
| `waveProfile(depth, wave)` | 적 HP `1.42^(depth-1)`, 피해 `1.22^(depth-1)`, SOUL 보상 `1.32^(depth-1)`, 해당되는 값에 `1 + 0.14 * (wave - 1)`을 곱한다. 웨이브 5가 보스 웨이브다 |
| `hudSnapshot(config, state)` | 미리 서식을 입힌 SOUL, 수입, 다음 비용, CORE, 되돌리기 상태 |

층/웨이브 스케일링 상수는 Lich Rich 프로토타입의 게임 쪽 전투 수치다. `export engine`은 이 값을 담지 않으므로 `LICH_RICH_FLOOR_SCALING`에 두었고 호출마다 바꿀 수 있다.

금액은 JavaScript 숫자로 읽는다. 이 경제의 범위에서는 충분히 정확하다. 약 `1e15`를 넘어 커지는 게임은 큰 수 타입으로 바꿔 쓰는 것이 좋다.

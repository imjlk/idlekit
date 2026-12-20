# idlekit 사용 가이드

이 문서는 모든 CLI 명령을 훑어보는 레퍼런스입니다.

먼저 아래에서 출발점을 고르세요.

1. 내 게임을 바로 시작하고 싶다: [start-here-cli-designer.md](./start-here-cli-designer.md)
2. canonical 실전 예제를 먼저 보고 싶다: [virtual-scenario-design.md](./virtual-scenario-design.md)
3. 명령 흐름만 빠르게 익히고 싶다: [tutorial-step-by-step.md](./tutorial-step-by-step.md)

역할 기준 시작점:

- 내 게임을 바로 시작: `examples/tutorials/11-my-game-v1.json`
- 명령만 빠르게 체험: `examples/tutorials/01-cafe-baseline.json`
- canonical 실전 예제: `examples/tutorials/14-orbital-foundry-v1.json`, `15-orbital-foundry-compare-b.json`, `16-orbital-foundry-tune.json`

## 1. 개발 환경 준비

필수:

- Bun 1.4.2+
- TypeScript(워크스페이스 dev dependency로 이미 포함)

설치와 기본 검증:

```bash
bun install
bun run typecheck
bun run test
bun run build
```

## 2. CLI 실행 방식

개발 중(권장):

```bash
bun run --cwd packages/cli dev -- --help
```

빌드 결과 실행:

```bash
bun run --cwd packages/cli build
bun packages/cli/dist/main.js --help
```

설치형 실행:

```bash
bun link --cwd packages/cli
idk --help
```

JS 번들:

```bash
bun run --cwd packages/cli build
```

`build:bin`은 standalone 실행 파일을 만들지 않는다. `@opentui/core`의 플랫폼 패키지와 asset loader는 인라인할 수 없다.

시나리오 템플릿 생성:

```bash
bun run --cwd packages/cli dev -- init scenario --wizard true --track personal --preset builder --out ../../tmp/my-game-v1.json
bun run --cwd packages/cli dev -- tune ../../tmp/my-game-v1.json --wizard true
bun run --cwd packages/cli dev -- init scenario --track intro --preset session --out ../../tmp/new-scenario.json
bun run --cwd packages/cli dev -- init scenario --track design --preset builder --out ../../tmp/design-scenario.json
bun run --cwd packages/cli dev -- init scenario --track personal --preset builder --out ../../tmp/my-game-v1.json
bun run --cwd packages/cli dev -- init scenario --track personal --preset builder --out ../../tmp/my-game-v1.json --name "Space Miner"
bun run --cwd packages/cli dev -- init scenario --track personal --preset session --out ../../tmp/my-session-game.json
bun run --cwd packages/cli dev -- init scenario --track personal --preset longrun --out ../../tmp/my-longrun-game.json
bun run --cwd packages/cli dev -- init scenario --preset cookie-clicker --out ../../tmp/my-clicker.json
```

장르 프리셋(`cookie-clicker`, `tycoon`, `prestige-heavy`, `crafting`, `session-arcade`)은 내장 모델 위의 시나리오 하나를 쓴다. 튜토리얼은 [examples/genres](../examples/genres/README_ko.md)에 있다.

preset 기본값:

- `intro=session`
- `design=builder`
- `personal=builder`

사람이 직접 보는 review 경로:

```bash
idk review doctor
bun run --cwd packages/cli dev -- review evaluate ../../examples/tutorials/11-my-game-v1.json
bun run --cwd packages/cli dev -- review compare ../../examples/tutorials/11-my-game-v1.json ../../examples/tutorials/12-my-game-compare-b.json
idk setup completions --shell zsh
idk doctor --fix true --shell zsh
idk setup plugin-trust --plugin ../../examples/plugins/custom-econ-plugin.ts --out ../../tmp/plugin-trust.json
```

`idk doctor`는 셸 rc에 completions 블록이 없으면 경고(`warn`, JSON에서는 `severity: "warning"`)로만 표시하고 전체 결과를 실패로 만들지 않습니다.

권장 interactive 순서:

1. `idk init scenario --wizard`
2. `idk review doctor`
3. `idk review evaluate`
4. `idk review compare`
5. `idk tune --wizard`

## 3. 기본 워크플로우

### 3.0 목적별 시작점

무엇을 하려는지에 따라 시작 파일을 먼저 고르는 편이 빠릅니다.

- 내 게임 초안 바로 실행: `examples/tutorials/11-my-game-v1.json`
- 개인용 대조군 비교: `examples/tutorials/12-my-game-compare-b.json`
- 개인용 튜닝 시작점: `examples/tutorials/13-my-game-tune.json`
- 명령 체험: `examples/tutorials/01-cafe-baseline.json`
- 설계 예시 분석: `examples/tutorials/14-orbital-foundry-v1.json`
- 대조군 비교: `examples/tutorials/15-orbital-foundry-compare-b.json`
- 전략 파라미터 탐색: `examples/tutorials/16-orbital-foundry-tune.json`
- 설명 문서: [start-here-cli-designer.md](./start-here-cli-designer.md), [virtual-scenario-design.md](./virtual-scenario-design.md)

### 3.1 시나리오 검증

```bash
bun run --cwd packages/cli dev -- validate ../../examples/simple-linear.json
```

플러그인 포함 검증:

```bash
bun run --cwd packages/cli dev -- validate ../../examples/simple-linear.json --plugin ./my-plugin.ts --allow-plugin true
```

플러그인 신뢰 정책(권장):

```bash
SHA=$(shasum -a 256 ../../examples/plugins/custom-econ-plugin.ts | awk '{print $1}')
bun run --cwd packages/cli dev -- validate ../../examples/plugins/plugin-scenario.json \
  --plugin ../../examples/plugins/custom-econ-plugin.ts \
  --allow-plugin true \
  --plugin-root ../../examples/plugins \
  --plugin-sha256 ../../examples/plugins/custom-econ-plugin.ts=$SHA
```

신뢰 파일 기반 정책(권장 2):

```bash
cat > ./tmp/plugin-trust.json <<'JSON'
{
  "plugins": {
    "../../examples/plugins/custom-econ-plugin.ts": "<sha256>"
  }
}
JSON

bun run --cwd packages/cli dev -- validate ../../examples/plugins/plugin-scenario.json \
  --plugin ../../examples/plugins/custom-econ-plugin.ts \
  --allow-plugin true \
  --plugin-root ../../examples/plugins \
  --plugin-trust-file ./tmp/plugin-trust.json
```

### 3.2 시뮬레이션

```bash
bun run --cwd packages/cli dev -- simulate ../../examples/simple-linear.json
```

오버라이드:

```bash
bun run --cwd packages/cli dev -- simulate ../../examples/simple-linear.json \
  --duration 1800 \
  --step 1 \
  --strategy greedy \
  --offline-seconds 3600 \
  --seed 42 \
  --state-out ../../tmp/sim-state.json \
  --fast true \
  --event-log-enabled true \
  --event-log-max 2000 \
  --format json
```

실행 구성:

- `evaluate`, `simulate`, `experience`, `ltv`, `review evaluate`의 `--strategy`는 등록된 strategy id다. `greedy`, `planner`, `scripted`는 그대로 내장이다. 모르는 id는 거부한다. flag에 적었다고 plugin을 자동으로 불러오지 않는다. `compare`와 `review compare`는 그 세 builtin enum만 받는다.
- `--engine`의 기본값은 `number`다. `scenario.engine`은 기록되는 metadata이며 실행 엔진을 고르지 않는다. `breakInfinity`는 명시 선택이다. `breakEternity`는 지원하지 않는 오류다. custom engine은 호출자가 이미 가진 trusted factory에서만 만든다.
- `compare`(`review compare` 포함), `tune`, `balance`도 `--engine breakInfinity`를 받는다. compare/tune replay artifact는 이 옵션을 보존하고 run identity에서 구분한다. `_meta.effectiveEngine`은 실제로 실행한 엔진이며, `tune --baseline-artifact`는 다른 엔진으로 만든 baseline을 거부한다. balance는 JSON/CSV에서 decimal 금액 결과와 목표를 유지한다. refresh와 `--check`에는 같은 엔진을 넘긴다. 시간, 횟수, CSV parameter 값은 유한한 JavaScript number로 남는다. model과 strategy는 선택한 엔진을 지원해야 한다.
- `--out`, `--artifact-out`, `--state-out`, `evaluate --out-dir` 파일은 명령이 읽는 파일을 덮어쓰지 않는다. positional 입력, `--scenario`, `--baseline`, `--rubric` 같은 입력 flag가 가리키는 파일, experiment spec이 가리키는 scenario나 plugin의 로컬 import처럼 다른 입력을 거쳐 읽은 파일이 대상이며, symlink나 hard link를 거쳐도 같다. plugin의 로컬 import는 `pluginDigest`가 다루는 파일이며, 계산된 `import()` specifier로만 닿는 모듈은 digest와 이 보호 모두에서 빠진다. 명령은 `CLI_USAGE`로 실패하고 입력을 그대로 둔다. `simulate --resume state.json --state-out state.json`은 state를 그 자리에 계속 저장한다.
- `--step`과 `--fast`는 simulate와 ltv에 적용된다. `evaluate`에서 experience까지 적용하려면 `--consistent-overrides true`가 필요하다. 단독 `experience` 명령에는 `--step`과 `--fast`가 없다. session pattern과 `--days`는 experience에 남는다.
- `scenarioHash`는 원래 시나리오 객체의 해시다. `effectiveRunHash`, `effectiveEngine`, `stageScope`는 선택적 `_meta`다. 그 해시는 `generatedAt`, 작업 디렉터리, 절대 경로를 빼며, 같은 digest 값이 같은 순서면 디렉터리가 달라도 같다. `--plugin` 순서는 해시에 남는다. 같은 model 또는 strategy id를 등록한 뒤쪽 plugin이 앞쪽을 대신하기 때문이다. 각 `pluginDigest` 값은 plugin 파일과 로컬 import(`./`, `../`, 절대 경로, `file:` URL)로 닿는 파일을 plugin 디렉터리 기준 경로와 함께 담는다. 로컬 import가 없는 plugin은 파일 sha256을 그대로 쓴다. 설치된 패키지와 그 밖의 bare specifier는 해시하지 않는다. `--plugin-sha256`과 trust file은 plugin 파일만 고정한다. `TC-05`는 `ScenarioV1`을 contract generator에 등록한다. `idlekit.resolved-run-configuration`은 CLI plan id이며 생성 schema가 아니다.
- `money >= 1aa` 같은 금액 목표는 number 엔진과 `breakInfinity` 모두 amount 경로의 `parseMoney`를 쓴다. `1e400`은 `breakInfinity`에 남고 `Number`로 먼저 바꾸지 않는다.
- strategy params는 기본이 legacy raw다. 내부 schema adapter는 외부 Standard Schema 패키지와 같은 계약이 아니다.
- `evaluate`는 시나리오를 한 번 컴파일하고, simulate, experience, ltv는 그 plan에서 새 model과 strategy를 연다.

리플레이 아티팩트 저장(표준 포맷):

```bash
bun run --cwd packages/cli dev -- simulate ../../examples/simple-linear.json \
  --duration 1800 \
  --seed 42 \
  --run-id sim-run-001 \
  --artifact-out ../../tmp/sim.artifact.json \
  --format json
```

artifact에는 재실행 커맨드(`replay.commandLine`)와 검증 키(`runId/seed/scenarioHash/gitSha/pluginDigest/resultHash`)가 함께 기록됩니다.

artifact 재현성 검사:

```bash
bun run --cwd packages/cli dev -- replay verify ../../tmp/sim.artifact.json --format json
```

오프라인 보상(catch-up)만 먼저 반영하고 이어서 시뮬레이션하려면 `--offline-seconds`를 사용합니다.
출력에는 `offline` 요약과 `totalElapsedSec`가 함께 포함됩니다.
`durationSec`는 온라인 틱 초를, `totalElapsedSec`는 지급된 오프라인 틱 초와 저장된 이전 실행 시간을 포함한 합계를 셉니다. 새 저장 파일은 `meta.totalElapsedSec`를 보존하며, 이 값이 없는 이전 저장 파일은 저장된 구간에 한해 타임스탬프 차이를 사용합니다. 액션 로그의 `elapsedSec`는 액션 직전까지의 틱 초(세션의 앞선 지급 구간 포함)이고 `t`는 절대 시각입니다. LTV의 `timeToFirstUpgradeSec`도 이 경과 시간을 사용하므로 큰 시작 타임스탬프의 반올림 영향을 받지 않습니다.

코어 API의 메모리 내 `runScenario`와 `applyOfflineSeconds` 결과에서는 `@idlekit/core`의 `runElapsedSec`를 가져와 `runElapsedSec(run)`으로 시뮬레이션 시간을 읽습니다. 이 함수는 틱 초의 합인 `run.stop.elapsedSec`를 사용합니다. 시작 `state.t`가 크면 `run.end.t - run.start.t`는 다르게 반올림될 수 있습니다. 예를 들어 `1e15`에서 0.1초 틱을 열 번 실행하면 시뮬레이션 시간은 약 1초이지만 타임스탬프 차이는 1.25초입니다. stop 기록이 없는 결과는 타임스탬프 차이를 사용합니다. `budget` 중단은 실제 실행한 시간만 보고하므로, 계산에 요청한 전체 구간이 필요하면 `assertHorizonReached(run, label)`로 확인합니다.

`simulateSessionPattern` 결과에서는 벽시계 경과 시간은 `summary.elapsedSec`, 활성 플레이의 틱 초는 `summary.activeSec`, 오프라인으로 지급한 틱 초는 `summary.offlineCreditedSec`를 읽습니다. 합쳐진 `session.run`에는 개별 실행의 stop 기록이 없으므로 `runElapsedSec(session.run)`은 타임스탬프 차이를 사용합니다. `summary.rewardSec`도 보상 타임스탬프 차이입니다. 시뮬레이션한 틱 초가 필요하면 활성 시간과 오프라인 지급 시간의 합계를 사용합니다.

`simulateSessionPattern`은 선택적인 `prepareOffline` 콜백도 받습니다. 비어 있지 않은 부재마다 그 gap의 reward tick 전에 한 번 동기적으로 호출되며, `ctx`, `model`, 상태 스냅샷, `seconds`, `wallStartT`, `wallEndT`, 현재 policy 스냅샷을 받습니다. 그 gap에만 적용할 `model`, `stepSec`, cap/decay `policy`를 돌려줄 수 있습니다. policy로 `{}`를 주면 cap과 decay가 모두 빠지고, action policy는 `scenario.run.offline.actions`에 남습니다. reward tick, goal, until 검사, 벽시계와 보상 시간 계산은 SDK가 그대로 수행하므로 지급 시간과 손실 시간은 준비된 policy를 따릅니다. 시나리오 JSON 필드가 아닌 SDK 콜백입니다. 한 tick 정산 패턴은 [Game-specific offline settlement](../packages/core/README.md#game-specific-offline-settlement)를 참고합니다.

콜백의 `nextActiveBlock`은 다음 접속 일정을 담고, 마지막 부재 구간에서는 `null`입니다. 목표 달성이나 `until` 조건으로 예정된 접속 전에 실행이 끝날 수 있습니다. 실제 복귀 횟수는 `session.segments`에서 오프라인 구간 직후에 플레이 시간이 0보다 큰 활성 구간이 몇 번 나오는지 세면 됩니다. 활성 이용자 하루당 매출을 구할 때는 플레이한 날짜마다 한 번씩 집계하는 `summary.activeDays`를 사용합니다. 예제에서는 부재를 두 번 정산하고 실제 복귀를 한 번 기록합니다. [실행 가능한 SDK 예제](../examples/session/offline-preparation.ts)

또한 `run.id`, `run.seed`, `run.generatedAt`, `summaries.eventLog/offline`가 표준 관측 필드로 포함됩니다.
JSON 출력에는 `_meta`가 추가되어 `cliVersion/gitSha/scenarioHash`를 함께 기록합니다.

저장 상태에서 재개:

```bash
bun run --cwd packages/cli dev -- simulate ../../examples/simple-linear.json \
  --resume ../../tmp/sim-state.json \
  --duration 600 \
  --format json
```

상태 파일(`--state-out`) 표준 필드:

- `v`, `unit`, `t`, `wallet`, `maxMoneyEver`, `prestige`, `vars`
- `meta.scenarioPath`, `meta.savedAt`, `meta.runId`, `meta.seed`
- `meta.cliVersion`, `meta.gitSha`, `meta.scenarioHash`
- `strategy.id`, `strategy.state` (전략이 상태 snapshot을 지원할 때)

재개(`--resume`) 규칙:

- state json은 실행 전에 구조 검증됩니다. 깨진 파일은 `[SIM_STATE_INVALID_JSON]`으로 실패합니다.
- 저장된 `unit`과 현재 시나리오 단위가 다르면 `[SIM_STATE_UNIT_MISMATCH]`로 실패합니다.
- 저장된 `engine.name`이 현재 실행 엔진(`--engine`, 기본 `number`)과 다르면 `[SIM_STATE_ENGINE_MISMATCH]`로 실패합니다. engine 필드가 없는 이전 state는 `number`로 읽습니다.
- state에 `strategy`가 있으면 현재 실행 전략과 `id`가 같아야 하며, 다르면 `[RESUME_STRATEGY_MISMATCH]`로 실패합니다.
- state에 전략 상태가 있는데 해당 전략이 restore를 지원하지 않으면 실패합니다.

권장:

- 재현 가능한 리플레이/튜닝 비교가 필요하면 `--resume` 실행 시 `--strategy` override를 생략하고, 시나리오 기본 전략을 그대로 사용하세요.
- 내장 `scripted` 전략은 cursor 상태를 저장/복원하므로 연속 실행과 분할 재개 결과를 맞출 수 있습니다.

### 3.3 ETA 분석

돈 목표:

```bash
bun run --cwd packages/cli dev -- eta ../../examples/simple-linear.json \
  --target-money 1e6 \
  --mode simulate
```

순자산(net worth) 목표 + analytic 비교:

```bash
bun run --cwd packages/cli dev -- eta ../../examples/simple-linear.json \
  --target-worth 1e6 \
  --mode analytic \
  --diff simulate
```

simulate 상세 run payload가 필요할 때만:

```bash
bun run --cwd packages/cli dev -- eta ../../examples/simple-linear.json \
  --target-worth 1e6 \
  --mode simulate \
  --include-run true \
  --format json
```

### 3.4 성장 구간 분석

```bash
bun run --cwd packages/cli dev -- growth ../../examples/simple-linear.json \
  --window 60 \
  --series money \
  --trace-every 1
```

### 3.5 프레스티지 사이클 분석

```bash
bun run --cwd packages/cli dev -- prestige-cycle ../../examples/simple-linear.json \
  --scan 300..1800 \
  --step 60 \
  --horizon 3600 \
  --cycles 10 \
  --objective netWorthPerHour
```

### 3.6 리포트 생성

```bash
bun run --cwd packages/cli dev -- report ../../examples/simple-linear.json \
  --checkpoints 60,300,900,3600 \
  --include-growth true \
  --include-ux true \
  --format md
```

### 3.7 시나리오 비교

```bash
bun run --cwd packages/cli dev -- compare ../../examples/simple-linear.json ../../examples/simple-linear.json \
  --metric endNetWorth
```

ETA 비교(목표 worth 지정):

```bash
bun run --cwd packages/cli dev -- compare ../../examples/simple-linear.json ../../examples/simple-linear.json \
  --metric etaToTargetWorth \
  --target-worth 1e6 \
  --max-duration 86400
```

재현성 고정 + artifact 저장:

```bash
bun run --cwd packages/cli dev -- compare ../../examples/tutorials/01-cafe-baseline.json ../../examples/tutorials/03-cafe-compare-b.json \
  --metric endNetWorth \
  --seed 17 \
  --run-id compare-run-001 \
  --artifact-out ../../tmp/compare.artifact.json \
  --format json
```

여러 시드로 판정:

```bash
bun run --cwd packages/cli dev -- compare ../../examples/tutorials/30-lucky-forge-v1.json ../../tmp/lucky-forge-b.json \
  --metric endNetWorth \
  --seeds 10 \
  --format md
```

B(`../../tmp/lucky-forge-b.json`)는 `30-lucky-forge-v1.json`에서 `model.params.stochastic.crit.chance`만 바꾼 사본이다.


- `--seeds <n>`은 A와 B에 같은 시드를 적용해 2~1000회 비교한다. `review compare`에서도 쓸 수 있다. `--seed` 또는 기본 시드를 기준으로 인덱스 0부터 `logicalDrawSeed(seed, i)`를 계산하고, 중복을 건너뛰어 서로 다른 시드 `n`개를 선택한다. `n`을 늘려도 앞선 시행의 시드는 유지된다. `compare --seed <시행 시드>`로 개별 시행을 재현할 수 있다.
- 지표마다 A 승, B 승, 동률인 시드를 세고, 동률을 뺀 나머지에서 B가 이긴 비율에 정확한(Clopper-Pearson) 95% 구간을 붙인다. 구간이 1/2보다 위면 `better`는 `b`, 아래면 `a`, 모든 시드가 동률이면 `tie`, 그 밖에는 `inconclusive`다. 한쪽이 모두 이겨도 승패가 난 시드가 6개 이상이어야 95%를 넘는다.
- `measured`는 각 쪽의 하위 중앙값 시행 값이다. `seeds`에는 승패 수, 구간, 양쪽 범위, 모든 시행이 들어간다.
- 어느 시행이든 비교 경고가 나면 그 지표는 순위를 내지 않는다(`undetermined`). `_meta.comparisonWarnings`는 경고를 낸 시행 시드를 함께 적는다.
- `--seeds`는 run id를 바꾸지만 기본 시드는 바꾸지 않는다. 차트는 그리지 않으므로, 한 시행을 `--seed`로 따로 그린다.

주의:

- `etaToTargetWorth` metric은 `--target-worth`가 필수입니다.

주요 출력 필드:

- `detail.source`
- `measured.a`, `measured.b`
- `seeds`(`--seeds`일 때): `wins`, `bWinShare`, `range`, `trials`
- `insights.drivers`

### 3.8 전략 튜닝

```bash
bun run --cwd packages/cli dev -- tune ../../examples/simple-linear.json \
  --tune ../../examples/tune-simple.json \
  --artifact-out ../../tmp/tune-latest.json \
  --format json
```

주의:

- `tune` 결과는 구조상 중첩 객체가 많으므로 `json` 출력 권장

회귀 비교:

```bash
bun run --cwd packages/cli dev -- tune ../../examples/simple-linear.json \
  --tune ../../examples/tune-simple.json \
  --baseline-artifact ../../tmp/tune-baseline.json \
  --regression-tolerance 0.05 \
  --fail-on-regression true \
  --artifact-out ../../tmp/tune-latest.json \
  --format json

bun run tune:regress --baseline ../../tmp/tune-baseline.json --current ../../tmp/tune-latest.json --tolerance 0.05
```

`tune --artifact-out`도 동일한 replay artifact 표준(`idk.replay.artifact`)을 사용합니다.

주요 출력 필드:

- `report.best`
- `report.top`
- `insights.patterns`
- `insights.scoreSpread`

### 3.9 LTV 구간 스냅샷

요청 구간(30m/2h/24h/7d/30d/90d) KPI를 한 번에 계산:

```bash
bun run --cwd packages/cli dev -- ltv ../../examples/tutorials/14-orbital-foundry-v1.json \
  --horizons 30m,2h,24h,7d,30d,90d \
  --step 600 \
  --fast true \
  --value-per-worth 0.001 \
  --plugin ../../examples/plugins/custom-econ-plugin.ts \
  --allow-plugin true \
  --format json
```

artifact 저장:

```bash
bun run --cwd packages/cli dev -- ltv ../../examples/tutorials/14-orbital-foundry-v1.json \
  --horizons 30m,2h,24h,7d,30d,90d \
  --step 600 \
  --fast true \
  --seed 19 \
  --run-id ltv-run-001 \
  --artifact-out ../../tmp/ltv.artifact.json \
  --format json
```

`--value-per-worth`를 주면 `economyValueProxy`가 함께 출력됩니다.
값을 주지 않으면 `netWorth` 중심 KPI 테이블만 출력됩니다.

주요 출력 필드:

- `horizons[].monetization.cumulativeLtvPerUser`
- `horizons[].monetization.cumulativeLtvQuantiles` (uncertainty 활성 시, 키는 정확한 백분율: `q50`, `q2.5`)

LTV는 할인하지 않은 누적값이다. H일 구간은 설치일(day 0)을 포함한 `[0, H)` 일을 센다.
설치일은 telemetry와 `calibrate`처럼 day 0이며, 마지막 소수 일은 그날의 리텐션으로 나눠 센다.
- `monetization.assumptions.defaulted`: 시나리오에 없어 내장 placeholder 값을 쓴 입력 경로 목록(예: `monetization.retention.d1`, `monetization.revenue.arppuDaily`). 같은 목록을 stderr에 `[warning]` 한 줄로도 출력한다. 리텐션 앵커, `longTailDailyDecay`, `payerConversion`, `arppuDaily`, `adArpDau`를 모두 시나리오에 적으면 `monetization.assumptions.warning`은 `null`이다. 기본값으로 계산한 LTV는 추정치가 아니라 placeholder로 취급한다.
- `horizons[].guardrails.timeToFirstUpgradeSec`
- `horizons[].guardrails.stallRatio`
- `horizons[].guardrails.actionMix`
- `horizons[].guardrails.growthLog10PerDay`

#### 기간별 SKU 매출 비교

저장소 루트에서 [예제 카탈로그](../examples/stage-combat/sku-catalog.json)를 카페 시나리오와 함께 실행한다.

```sh
idk ltv examples/tutorials/01-cafe-baseline.json --horizons 7d,30d,37d --step 3600 --sku-catalog examples/stage-combat/sku-catalog.json --artifact-out sku-run.json --format json
idk replay verify sku-run.json
```

상품 가격은 10달러이고 재구매 대기 시간은 12일이다. 30일에 두 번까지 구매할 수 있어 구매일은 0일, 12일, 30일이다. 각 기간의 끝은 제외하므로 7일, 30일, 37일의 결제자당 누적 매출은 각각 10달러, 20달러, 30달러다. 한 세그먼트에서 각 SKU의 구매 규칙은 하나만 지정한다. 첫 구매 가능일에 첫 제한 기간이 시작된다. 기간을 생략하면 전체 기간에 한도를 적용한다.

JSON의 `horizons[].sku.blendedPayerArppu`는 기간별 결제자당 매출이다. `skuCatalog`는 하루 미만을 포함해 요청한 기간 중 가장 긴 기간의 상세 보고서다. CSV에는 `skuPayerArppu`와 `skuCurrency`가 추가된다. 사용자당 LTV는 시나리오의 결제 전환율·잔존율·매출 가정을 유지한다. 두 지표를 더하면 구매액이 중복될 수 있다. 실제 추정에는 통화와 가정값을 확인한다.

카탈로그 내용을 정규화한 뒤 계산한 `contentHash`가 보고서 식별에 쓰인다. 경로만 바꾸면 식별자가 유지된다. 가격을 바꾸면 시뮬레이션 시드는 유지되고 기본 실행 ID는 바뀐다. 리플레이 검증에는 기록된 위치에 원본 파일이 있어야 한다.

### 3.10 실데이터 캘리브레이션

관측 종료일을 명시한 코호트와 시나리오 가정을 비교하는 방법은
[플레이 데이터 검증 가이드](./player-telemetry_ko.md)를 따른다. 설치자 전체를
분모로 쓰고 미관측 일수는 0으로 채우지 않는다. 여러 코호트의 비교, 시나리오 대비
드리프트 감지, 패치 → 검증 → `ltv` 재실행과 전후 비교, 리텐션 A/B 실험 설계는
[텔레메트리 루프](./player-telemetry_ko.md#텔레메트리-루프)의 `idk telemetry`를 쓴다.

아래 명령은 관측 기간을 명시하지 않은 **탐색용 추정**이다. 코호트 검증에는 위
가이드의 `--observed-through-day`와 `--scenario`를 함께 쓴다.

```bash
bun run --cwd packages/cli dev -- calibrate ../../tmp/telemetry.csv \
  --input-format csv \
  --format json
```

캘리브레이션 결과의 `diagnostics`에는 아래 상관 진단이 포함됩니다.

- `estimatedCorrelationRaw`: 원시 상관 추정치
- `estimatedCorrelation`: 신뢰도 기반 shrinkage(0으로 수축) 적용값
- `correlationConfidence`: 샘플 수/분산 기반 신뢰도(0~1)
- `correlationDiagnostics`: pair별 `raw/value/confidence/sampleSize/variance`

## 3.11 KPI 리그레션 게이트

`kpi:report` 생성물과 baseline을 비교해 장기 지표 회귀를 CI에서 막습니다.

```bash
bun run kpi:report
bun run kpi:regress
```

CLI 명령(동등 동작):

```bash
bun run --cwd packages/cli dev -- kpi regress \
  --baseline ../../examples/bench/kpi-baseline.json \
  --current ../../tmp/kpi-report.json \
  --format json
```

기본 게이트 항목:

- `at7d/at30d/at90d.endNetWorth` 최소 비율(`--min-worth-ratio`, 기본 `0.97`)
- `stallRatio` 증가 한계(`--max-stall-delta`, 기본 `0.03`)
- `droppedRate` 증가 한계(`--max-dropped-delta`, 기본 `0.03`)

CSV 권장 컬럼:

- `user_id`
- `day`
- `revenue` (iap)
- `ad_revenue`
- `acquisition_cost` (선택)
- `active` (선택)

## 4. 레지스트리 조회 명령

모델:

```bash
bun run --cwd packages/cli dev -- models list --format md
```

전략:

```bash
bun run --cwd packages/cli dev -- strategies list --format md
```

목표(Objective):

```bash
bun run --cwd packages/cli dev -- objectives list --format md
```

Replay:

```bash
bun run --cwd packages/cli dev -- replay verify ../../tmp/sim.artifact.json --format json
```

KPI:

```bash
bun run --cwd packages/cli dev -- kpi regress --baseline ../../examples/bench/kpi-baseline.json --current ../../tmp/kpi-report.json --format json
```

## 5. 출력 계약(JSON Schema)

CLI JSON 출력 계약은 아래 스키마를 기준으로 관리됩니다.

- `docs/schemas/simulate.output.schema.json`
- `docs/schemas/eta.output.schema.json`
- `docs/schemas/compare.output.schema.json`
- `docs/schemas/tune.output.schema.json`
- `docs/schemas/ltv.output.schema.json`
- `docs/schemas/calibrate.output.schema.json`
- `docs/schemas/artifact.v1.schema.json`
- `docs/schemas/replay.verify.output.schema.json`
- `docs/schemas/kpi.regress.output.schema.json`

공통 규칙:

- `--format` 기본값은 `md`
- `--out`을 주지 않으면 stdout
- 정렬은 id 기준 오름차순(모델은 id + version)

## 5. 출력 포맷과 파일 저장

공통 옵션:

- `--format json|md|csv`
- `--out <path>`
- `--seed <n>`(`simulate`, `experience`, `evaluate`, `compare`, `tune`, `ltv`): `0..4294967295` 범위의 정수만 받는다. 난수 생성기는 seed를 32비트로 줄이므로, 소수·음수·범위 밖 값은 `_meta.seed`에는 그대로 기록되면서 실제로는 다른 난수열로 실행되었다. 이제 이런 값은 실행 전에 `CLI_USAGE`로 실패한다.

숫자 표시 정책:

- number 엔진은 금액을 `String(n)`, 즉 같은 double로 되돌아가는 가장 짧은 문자열로 쓴다. 그래서 JSON에 `"81276.59999999998"` 같은 값이 보일 수 있고, 이것이 실행이 만든 정확한 값이다.
- JSON, CSV, replay artifact, 저장 state는 이 무손실 문자열을 그대로 유지한다. resume, replay 검증, 실행 hash가 이 값에 의존한다.
- `--format md`는 사람이 읽는 출력이라, 표와 블록의 일반 소수 값을 유효숫자 12자리로 반올림하고 끝의 0을 지운다(`81276.59999999998` → `81276.6`). 정수, 지수 표기나 엔진 고유 문자열(예: break_infinity `1.5e300`), 숫자가 아닌 문자열은 바꾸지 않는다.

차트 옵션(`simulate`, `experience`, `compare`, `experiment`):

- `--chart-out <file.svg>`: 의존성 없는 SVG 차트
- `--chart-data-out <file.json>`: `idlekit.chart-data.v1` 차트 데이터
- `--chart-max-points <n>`: 시리즈당 점 수(기본 512, `experiment` 제외)

일반 출력은 그대로 유지된다. `experience --format md`, `review evaluate`, `review compare`, `experiment --format md`에는 `## Decision hints` 섹션이 들어간다. `experience`에서는 `## Next checks` 앞에 오고, `review evaluate`와 `experiment`에서는 그 뒤에 저장 파일, balance check, 경고, artifact 섹션이 올 수 있다. 읽는 법은 [차트와 의사결정 힌트](./chart-interpretation_ko.md)를 본다.

예:

```bash
bun run --cwd packages/cli dev -- simulate ../../examples/simple-linear.json \
  --format json \
  --out ../../tmp/sim-result.json
```

## 6. 내장 구성요소

기본 모델:

- `linear@1`

내장 전략:

- `scripted`
- `greedy`
- `planner`

내장 objective:

- `endMoneyLog10`
- `endNetWorthLog10`
- `netWorthPerHourLog10`
- `prestigePointsPerHourLog10`
- `growthLog10PerHour`
- `etaToTargetWorthNegSec`
- `pacingBalancedLog10`

## 7. 자주 겪는 문제

`Scenario invalid`:

- `model.id/version`이 레지스트리에 없는 경우
- `initial.wallet.amount`가 문자열이 아닌 경우
- `clock.stepSec <= 0`

`Unknown strategy/objective`:

- 플러그인 경로 누락
- 플러그인 export 형식 불일치

ETA analytic 정확도:

- 모델이 `analytic()` 힌트를 충분히 제공하지 않으면 simulate 대비 오차가 커질 수 있습니다.

`validate`에서 migration notice가 출력될 수 있음:

- `schemaVersion` 누락/legacy `ltv` 블록이 자동 정규화된 경우 안내 메시지가 출력됩니다.

## 8. 플러그인 실전 예제

아래 예제로 커스텀 model/strategy/objective를 한 번에 확인할 수 있습니다.

- [examples/plugins/README.md](../examples/plugins/README.md)

빠른 실행:

```bash
bun run --cwd packages/cli dev -- validate ../../examples/plugins/plugin-scenario.json \
  --plugin ../../examples/plugins/custom-econ-plugin.ts \
  --allow-plugin true

bun run --cwd packages/cli dev -- simulate ../../examples/plugins/plugin-scenario.json \
  --plugin ../../examples/plugins/custom-econ-plugin.ts \
  --allow-plugin true \
  --format json
```

### 게임 엔진 연동

`export engine`, `import scenario`, `verify runtime`은 시나리오를 Godot, Unity, 게임 쪽 코드와 연결합니다. 자세한 내용은 [engine-integration_ko.md](./engine-integration_ko.md)를 참고하세요.

```bash
idk export engine <scenario> --target godot --out economy.tres
idk import scenario <table.csv> --mapping <mapping.json> --out scenario.json
idk verify runtime <scenario> --plugin ./runtime-plugin.ts --allow-plugin true --seed 7
```

## 9. 화폐 라이브러리 단독 사용(@idlekit/money)

시뮬레이터(`@idlekit/core`)와 분리해서 화폐 처리만 사용할 수 있습니다.

```bash
bun run --cwd packages/money typecheck
bun run --cwd packages/money test
bun examples/money-package/run.ts
```

상세 API/정책 설명:

- [money-library.md](./money-library.md)

## 10. 릴리스 범위

포함한 선택 기능은 flow 진단, 가드된 해석 전진, opt-in Jev judge, 명시적 worker pool이다. flow는 건강 판정을 하지 않는다. 가드된 전진은 해석 수입이 fixed-step 수입과 같을 때만 건너뛴다. Jev는 `idk judge --provider jev`에서만 돌고 수치 판정이 아니다. worker pool은 명시적이며 기본 backend는 local이고 논리 인덱스로 정렬한다. pool을 선택하는 `idk` 명령이 없고 CLI 패키지는 라이브러리 entry를 export하지 않으므로, 배포된 CLI는 아직 pool에 닿지 않는다. 실행 시에는 선택이지만 릴리스 검사에서는 선택이 아니다. `tools/publish-gate.ts`가 저장소 전체 `typecheck`, `test`, `build`를 실행하고 그 안에 이들의 소스와 테스트가 들어 있으므로, 어느 하나가 실패해도 게시가 막힌다. `createBreakEternityEngine`은 미구현 placeholder다. 손계산 fixture는 [../examples/analysis/integration-matrix.json](../examples/analysis/integration-matrix.json)이다. 이 가이드는 npm에 게시하지 않는다. Node.js와 browser 런타임은 v1 호환 계약에 포함되지 않는다.

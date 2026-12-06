# 테스트 운영 가이드

v1 공식 지원 범위는 Bun `>=1.4.2`입니다. Node.js와 브라우저 런타임은 v1 호환성 계약에 포함하지 않습니다.

## 1. 테스트 런타임 규약

- 테스트 러너는 `bun:test`를 기본으로 사용합니다.
- CLI 테스트의 파일/프로세스 I/O는 가능한 한 `packages/cli/src/testkit/bun.ts`를 사용합니다.
- `packages/*/src` 비테스트 런타임 코드와 `tools/` 스크립트는 `node:` import 대신 Bun API를 우선 사용합니다.
- 이 규칙은 `bun run runtime:check`로 확인합니다.
- Node.js/브라우저 실행은 별도 명시가 없는 한 v1 공식 지원 범위에 포함하지 않습니다.

## 2. Compatibility fixture 정책

compatibility fixture는 `fixtures/compat/v1/` 아래에 둡니다.

- additive contract 확장일 때만 fixture를 추가
- 기존 fixture 수정은 compatibility 정책 재검토 없이는 하지 않음
- fixture를 추가하거나 갱신한 뒤에는 `bun run compat:check` 실행

## 3. 변경 시 필수 테스트 추가 규칙

시뮬레이션 루프/결제 정책 변경:

- `packages/core/src/sim/step.test.ts`
- `packages/core/src/sim/simulator.test.ts`

전략/목표 변경:

- 해당 전략 테스트(`greedy.test.ts`, `planner.test.ts`)
- objective/튜너 변경 시 `opt` 계열 테스트 파일 추가

CLI 출력 변경:

- `packages/cli/src/commands/listing.test.ts` 확장
- 필요한 경우 `writeOutput` 단위 테스트 추가

## 4. 성능 예산

성능 리그레션은 compiler prepare와 runtime을 구분합니다. `bench:sim:check`는 trace를 끈 짧은 representative corpus를 커밋된 baseline(`examples/bench/perf-baseline.json`)과 비교합니다. 평균과 `p95`만으로 통과를 선언하지 않습니다. 반복 횟수, 상대 변화, 절대 한도가 함께 넘을 때 gate가 실패합니다. 실패는 baseline을 다시 쓰지 않습니다. `tools/bench-sim.ts`는 시나리오 경로를 저장소 루트 기준으로 해석하고, 출력에는 저장소 기준 상대 경로를 기록합니다. 장기 corpus는 `bench:sim:suite:check`이며 `.github/workflows/performance-corpus.yml`가 실행합니다. `30m/2h/24h/7d/30d/90d` linear 시나리오를 포함합니다. `kpi:report`와 `kpi:regress`는 경제 gate이며 성능 gate와 별개입니다. [성능 예산](./performance-budget_ko.md)을 봅니다.

## 5. 권장 커밋 단위

- `feat(core): ...` 구현
- `test(core): ...` 회귀 테스트
- `docs: ...` 사용 문서

기능 구현과 테스트/문서를 분리하면 변경 추적과 릴리즈 노트 작성이 쉬워집니다.

## 시뮬레이션 적합성

`packages/core/src/testkit/conformance.ts`와 `packages/money/src/testkit/compareAmounts.ts`는 테스트 전용이다. 패키지 barrel은 이들을 export하지 않고, production build는 `src/testkit`을 제외한다.

`PR-01`은 동등성을 선언한 고정 단가에 `checkBulk`를 쓰고, 중간 보너스가 있는 모델은 선언하지 않는다. `PR-02`는 같은 tick 격자 분할에 `checkResume`를 쓰고, 상수 수입이 아니면 다른 step 크기를 같다고 요구하지 않는다. `PR-03`은 `checkTrialOrder`, `checkReplay`, `checkJsonRoundTrip`, `checkSnapshots`로 fresh trial이 draw 순서에 기대지 않는지 본다. `PR-05`는 `checkRetention`으로 경제 snapshot과 `stats`를 함께 비교해서, 잘린 이벤트 로그가 그 counter를 바꾸지 않는지 본다. `PR-04`는 `keepsPlannerRolloutFaithful`로 첫 대기가 대기로 남는지, rollout이 살아있는 context에 emit하지 않는지, 60초 prestige cooldown이 커밋된 step과 preview와 재개된 checkpoint에서 같은지 본다. `PR-06`은 `keepsSessionClocksDistinct`로 12시간 부재와 1시간 상한이 elapsed 12시간, credited 1시간으로 남는지, 그리고 끝난 하루가 24시간 wall horizon에 남는지 본다. `PR-07`은 `keepsResolvedRunConfiguration`으로 하나의 plan이 새 simulate 단계와 새 experience 단계를 여는지, planner preview가 step override를 보는지, `breakInfinity`가 `1e400`을 유한하게 두는지, semantic digest가 디렉터리를 무시하는지 본다. 재현 라벨은 `0x7107`이다. 실행 seed는 `1`이다. `TC-05`는 `keepsTypedContractSingleSource`, `keepsSemanticValidation`, `runsPublishedScenarioValidator`를 쓴다. corpus는 리터럴 시나리오이며 seed를 뽑지 않는다. `0`, `-1`, `NaN` step은 `validateScenarioV1`만 실패한다. 런타임은 알 수 없는 키를 허용한다. 테스트 seed는 사례 생성을 맡고, 게임 RNG seed는 그 스트림을 소비하지 않는 `gameSeedForCase`로 따로 만든다. 실패는 더 작은 값으로 축소되며 `fixtures/conformance/shrink-gap.json`으로 같은 경로를 다시 실패시킨다. 같은 tick 일정의 replay/resume, 관측 보관과 경제 상태의 분리, 상수 수입에서만 같은 step 비교, 동등성을 선언한 bulk, 부채를 금지한 결제, 유한 log 거리의 엔진 비교만 검사한다. 수식 초와 실행된 `etaSimulate`/`etaAnalytic` 결과는 라벨로 구분한다. `test:conformance`는 짧은 사례 수이고, `test:conformance:extended`는 주간 확장 corpus다. `PR-14`는 `checkConstantIncomeExperiment`로 상수 수입 실험이 약수 rate에서 목표 `T`에 `T/p`로 도달하고 도달 시간 elasticity가 `-p/p'`임을 확인한다. 이 관계는 typia validator를 실행하므로 두 적합성 스크립트는 `@ttsc/unplugin/bun-register`를 preload한다. 변환/evidence/graph가 빠진 확인은 작업 트리를 고치지 않는 임시 복사본으로 한다.

`bun run test:conformance:negative`는 `transform-present` 단계가 안정될 때까지 `test:conformance` 밖에 둔다.

## 연구탑 소비자 회귀 검사

`bun run install:smoke`는 설치된 tarball을 대상으로 `tools/fixtures/consumers/research-tower-smoke.ts`도 실행한다. [연구탑 fixture](../fixtures/regressions/research-tower.json)는 `source`에 기록된 `imjlk/mpgd-games` 커밋과 기준 SDK에서 추출한 꿈잡이, 부엉이, 확장 상한, 실바 귀환, 수동 생산, `1e400` 마나 여섯 사례다. 두 접속과 두 부재에서 포장된 지갑·환생·게임 상태, 보상 시계와 실제 시간, 보상 상한과 손실 시간, 귀환당 한 번 정산, 입력 보존을 검사한다. 기록된 십진수 보상 재구성에는 상대 오차 `1e-12`를 허용하고 최종 포장 상태는 정확히 일치해야 한다. `1e400` 마나 사례는 두 부재 모두 보상이 0이므로, Number 범위를 넘는 지갑이 포장·접속·정산을 거쳐도 그대로 남는지 보는 왕복 검사다. 그 크기에서의 보상 계산은 검사하지 않는다. 게임 변환기로 만든 합성 전체 설치 코호트로 분모, D1/D7 보정, 미관측 유지율·매출 가정 보존, 검토 필요 시 적용 거부도 검사한다.

기록된 게임/SDK 경계 계약 검사이며 온라인 결정과 정산 결과는 재생한다. 이후 게임 계산식 변경을 자동으로 검증하는 검사는 아니다. CI에는 게임 체크아웃이나 개인 경로가 필요 없다. 갱신하려면 IdleKit 루트에서 `bun tools/capture-tower-regression.ts <mpgd-games-checkout>`을 실행하고 출처 커밋과 기대값 변경을 검토한 뒤 `bun run install:smoke`를 실행한다. 생성기는 깨끗한 게임 소스의 실제 `settleAbsence`와 게임에 설치된 SDK 어댑터 결과를 대조한다. 게임 설치나 파일 변경은 하지 않는다.

`packages/cli/src/commands/nonfinite-money.test.ts`는 실제 compare/ETA/tune 명령에서 플러그인 오버플로를 검사한다. Number는 실패하고 breakInfinity의 유한한 `1e400`은 성공하며 미도달 ETA는 정상 결과로 유지한다. `big-number-engines.test.ts`는 선택한 엔진을 사용하는 artifact replay를 별도로 검사한다.

## 통합 행렬

`examples/analysis/integration-matrix.json`은 PR-20 손계산 fixture다. 시드 라벨은 `19`다. `packages/core/src/sim/integrationMatrix.ts`는 시뮬레이터를 호출하지 않고 상수 수입, 세션 예산, 견적 bulk, reset carry를 계산한다. step 격자 밖 horizon은 `packages/core/src/testkit/conformance.ts`의 선언된 `checkPartialFinalTick` relation이고 seed corpus도 그것을 실행한다. 테스트는 Number와 breakInfinity, scripted cursor, 이벤트 로그 끔/상한/전체, 기록된 offline 정책, 미달 목표, 그리고 미구현 `breakEternity` placeholder를 확인한다. flow 진단, 가드된 해석 전진, Jev judge, 명시적 worker pool은 포함된 선택 기능이다. 기본 명령 경로가 아니고, worker pool에 닿는 `idk` 명령은 아직 없다. 실행 시에는 선택이지만 릴리스 검사에서는 선택이 아니다. `tools/publish-gate.ts`가 저장소 전체 `typecheck`, `test`, `build`를 실행하고 그 안에 이들의 소스와 테스트가 들어 있으므로, 어느 하나가 실패해도 게시가 막힌다. `createBreakEternityEngine`은 지원하지 않는다. Orbital Foundry와 튜토리얼은 그대로 작업 예시다. CI `bun run test`가 이 파일을 포함한다. `bench:sim:suite:check`, `tune:regress`, `review:smoke`, 전체 `docs:verify`는 병렬 Linux CI job(`changesets`, `checks`, `typecheck`, `test`, `build`) 밖에 있다. 빠르지만 틀린 합계는 통과가 아니다. `bench:sim`은 매 실행의 `endMoney`를 [examples/bench/end-money.json](../examples/bench/end-money.json)과 비교하고, `--assert`에서는 불일치나 기록 없는 시나리오가 실패한다. 이 변경은 npm에 게시하지 않는다. Node.js와 browser 런타임은 v1 호환 계약에 포함되지 않는다.

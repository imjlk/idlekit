# 툴체인 pin

English version: [toolchain.md](./toolchain.md)

`TC-01`은 개발 compiler host를 pin하고 패키지 check/emit 스크립트를 `tsc`에서 바꾸지 않는다. `TC-02`가 그 전환을 한다. 제품 런타임은 Bun이다. 여기의 Node와 Go는 launcher와 native plugin host이며 제품 런타임 지원이 아니다.

## Pin

2026-12-06에 registry metadata를 확인했다. 버전은 exact다. `ttsc` pin은 `0.39.2`이고 `@ttsc/graph`, `@ttsc/lint`, `@ttsc/unplugin`은 `ttsc@^0.39.2`를 peer로 둔다. `@ttsc/evidence`는 `@ttsc/lint@>=0.31.0`을 peer로 둔다. `ttsc@0.39.2`의 peer는 `typescript@>=6.0.0 || >=7.1.0-0`이고 `7.0.2`가 이 범위를 만족한다.

| 패키지 | Pin | 이유 |
|---|---|---|
| `ttsc`, `@ttsc/lint`, `@ttsc/evidence`, `@ttsc/graph`, `@ttsc/unplugin` | `0.39.2` | Graph와 unplugin peer에 맞춘 같은 release 버전이다. |
| `typescript` | `7.0.2` | tooling용 npm `typescript`. `ttsc version`이 이 버전을 보고한다. 이 패키지를 설치해도 `ttsc`가 TypeScript 5 `tsc`로 돌아가지 않는다. |
| `typia` | `15.5.0` | `@ttsc/graph@0.39.2`의 `typia@^15.1.0` 범위 안이다. typia `15.5`는 `ttsc@>=0.38.0`을 peer로 둔다. core runtime dependency이기도 하다. |
| Bun | `1.4.5` | root `packageManager`. CI workflow도 같은 pin이다. 개발용 pin일 뿐이며 배포 패키지의 `engines.bun`은 계속 `>=1.4.2`다. `1.4.4` 이후로는 아래에 설명한 `directory mismatch` stderr 잡음이 나오지 않는다. |
| Node launcher | `>=22.15.0` | `ttsc@0.39.2`의 `engines.node`. CI smoke는 `26.11.1`을 쓴다. |
| Publish Node | `26.11.1` | release workflow. `publish:gate`와 패키지 prepack이 ttsc를 실행하므로 CI와 같은 Node다. |

`fixtures/toolchain/baseline.json`은 `265c6ed`의 읽기 전용 스냅샷이다 (`typescript` `^5.8.3`, typia `^9.7.2`, CI Bun `1.3.9`, ttsc 없음). `fixtures/toolchain/pins.json`이 이번 pin이다. `ttsc` 설치 실패를 `tsc`나 `tsx`로 다시 시도하지 않는다.

`ttsc version`은 ttsc 패키지와 해석된 TypeScript-Go 버전을 함께 출력한다. native compiler와 묶인 Go는 `@ttsc/<platform>-<arch>`에 있다. Graph는 별도 native 패키지 `@ttsc/graph-<platform>-<arch>`에 있으며 `@ttsc/graph`의 공개 `resolveGraphBinary` API로 찾는다. `TTSC_GRAPH_BINARY`와 `TTSC_GO_BINARY`는 비어 있거나 각각의 pin된 native 패키지를 가리켜야 한다. `toolchain:doctor`는 다른 경로를 거절하고, native Graph 패키지 누락은 진단 결과의 실패로 보고한다. Smoke는 `TTSC_TTSX_BINARY`도 지운다.

Bun `1.4.2`부터 `1.4.5`까지는 Node 호환 `process.version`을 보고하지만 `node:module.registerHooks`는 없다. `@ttsc/lint`는 경로가 `.js`로 끝나면 `process.execPath`로 `ttsx.js`를 실행해 `lint.config.ts`를 평가한다. `bun-register` 아래 그 실행 파일은 Bun이고 평가는 exit 1이다. `tools/ttsx-under-node`에는 `.js` 확장이 없어서 lint 패키지가 그 스크립트를 직접 실행하고, 스크립트는 실제 `node`로 `ttsc/lib/launcher/ttsx.js`를 `exec`한다. Windows에서는 `TTSC_TTSX_BINARY`에 Bun이 설치한 `node_modules/.bin/ttsx.exe` shim을 쓴다. Node가 직접 실행할 수 있는 파일이며, shell이 필요한 `.cmd` launcher의 직접 spawn 실패를 피한다. `bun-preload` fixture는 `TTSC_TTSX_BINARY`를 현재 플랫폼의 런처로 둔다. 제품 코드는 계속 Bun에서 돈다. 이것은 `tsc`나 `tsx` 폴백이 아니다.

## 명령

| Script | 실행 |
|---|---|
| `toolchain:doctor` | pin, Bun `1.4.5`, Node 하한, native binary, 묶인 Go, binary override |
| `toolchain:prepare` | typia·evidence fixture에 대한 `ttsc prepare`, 이어서 `ttsc cache paths --json` |
| `toolchain:smoke` | doctor와 아래 fixture 표 |

`TC-02`는 패키지 `typecheck`와 money/core `build`를 `ttsc`로 실행한다. 공개 스크립트 이름은 `typecheck`, `build`, `test`로 유지한다. 이 pin의 `tsc`는 TypeScript `7.0.2`다. 실패한 `ttsc`를 `tsc`나 `tsx`로 다시 시도하지 않는다.

| Program | Config | 소유 |
|---|---|---|
| money check | `packages/money/tsconfig.json` | 테스트를 포함한 `src`. 스크립트는 `--noEmit`을 붙인다. |
| money emit | `packages/money/tsconfig.build.json` | 테스트를 제외한 `src`. `target`, `module`, `declaration`, `sourceMap`은 `tsconfig.base.json`에 둔다. |
| core check | `packages/core/tsconfig.json` | 테스트와 `concreteValidator.probe.ts`를 포함한 `src`. |
| core emit | `packages/core/tsconfig.build.json` | 테스트와 `*.probe.ts`를 제외한 `src`. |
| CLI check | `packages/cli/tsconfig.json` | `src`, `scripts`의 일반 TypeScript. React/JSX 런타임 의존성이 없다. |
| CLI bundle | `packages/cli/scripts/cli-bundle.ts` | `@ttsc/unplugin/bun`을 붙인 `Bun.build`. JS bundle과 `build:bin` 실행 파일을 지원한다. |
| tools | `tsconfig.tools.json` | `tools/**/*.ts`, `noEmit`. 목록만 유지한다. |
| examples | `tsconfig.examples.json` | `examples/**/*.ts`와 `snippets/**/*.ts`, `noEmit`. 목록만 유지한다. |
| example plugin | `examples/plugins/tsconfig.json` | `custom-econ-plugin.ts`. 패키지 preload가 home `tsconfig.json`까지 올라가지 않도록 이 파일의 nearest project다. private `package.json`이 이 프로그램에 `@ttsc/lint`를 붙이지 않게 한다. |
| evidence | `tsconfig.evidence.json` | `TC-03` gate. `@ttsc/lint`가 `lint.config.ts`를 읽는다. `@ttsc/evidence`는 compiler plugin이 아니라 lint contributor다. |
| format | `tsconfig.format.json` | 새 evidence tool만 포함한다. `format.severity`는 `"error"`다. |
| graph | `tsconfig.graph.json` | money, core, CLI, tools의 `noEmit` 프로그램. `@ttsc/lint`는 `enabled: false`다. |
| solution | `tsconfig.solution.json` | `files: []`와 references. root `typecheck`는 이 파일을 `ttsc`에 넘기지 않는다. |

root `tsconfig.json`은 없다. root project는 `@ttsc/lint`를 자동으로 붙이고, 그 설정은 `TC-03`이다. 패키지 디렉터리의 `bunfig.toml`이 runtime과 `bun test` 모두에 `@ttsc/unplugin/bun-register`를 preload한다. preload는 프로세스 cwd만 보고 상위로 올라가지 않으므로 fixture의 `bunfig.toml`은 격리된다. 패키지 소스를 root에서 실행할 때는 `--preload @ttsc/unplugin/bun-register`를 붙인다. CLI testkit과 doctor의 source 재진입은 entry가 TypeScript이고 cwd가 repo root일 때 그 preload를 그대로 붙인다. `@idlekit/cli`의 `test` 스크립트는 CLI를 `ttsc`로 한 번만 `packages/cli/.test-bundle/`에 묶고 `IDLEKIT_CLI_ENTRY`를 설정해서, 스위트는 명령마다 프로그램을 다시 만들지 않고 그 JS를 실행한다. TypeScript entry를 `bun test`로 직접 실행하면 변환 비용이 그대로 든다. 패키지 timeout은 `90000`이고, 명령을 여러 번 띄우는 경우는 180초를 허용한다. 스크립트는 `bun test --parallel`로 CPU 코어마다 격리된 worker 하나씩 테스트 파일을 돌리고, `packages/cli/test-timings.json`을 읽어 가장 오래 걸리는 파일부터 시작한다. 파일이 추가되거나 비용이 크게 바뀌면 `--update-timings`로 이 파일을 갱신한다. 항목이 오래되었거나 없으면 시작 순서만 달라진다. 스위트 시간은 대부분 띄운 CLI 안의 시뮬레이션 작업이고 프로세스 시작(실행당 약 80ms)이 아니어서, 명령을 in-process로 옮기는 대신 파일을 나란히 실행한다. 오래 걸리는 `effectiveRunHash` 케이스는 한 파일이 전체를 붙잡지 않도록 `effective-run-hash*.test.ts` 네 파일로 나눴다. `replay:verify`, `kpi:report`, `docs:verify`는 `IDLEKIT_CLI_DIST=1`이고 `packages/cli/dist/main.js`가 있으면 그 파일을 실행한다. 아니면 `.test-bundle/main.js`를 재사용하고, 없으면 처음 한 번만 만든다. 번들 프로세스는 `--config`로 `tools/bundled-cli-bunfig.toml`을 가리켜 패키지 preload가 프로그램을 다시 만들지 않게 한다. `tools/ttsx-under-node`는 `lint.config.ts` 평가용 Node launcher로 남는다. 제품 런타임은 Bun이다.

CLI 실행, 하위 명령, 도움말, 자동완성, 오타 제안은 Gunshi를 사용한다. 위저드는 Clack을 사용하고 review 명령은 기본값이 Markdown인 보고서 alias다. Bunli, OpenTUI, React, 이미지 미리보기와 관련 override를 제거했다.

해결되지 않은 `T`의 `typia.validate<T>()`는 `ttsc` 오류다 (`non-specified generic argument`). `typiaStandardSchema<T>()`는 deprecated이며 `TypiaTransformMissingError`를 던진다. `typia.createValidate<Concrete>()`로 만든 함수를 `standardSchemaFromValidate()`에 넘긴다. `ConcreteQuota`, `validateConcreteQuota`, `concreteQuotaSchema`가 concrete probe다. emit된 JS가 `typia`를 import하므로 `@idlekit/core`의 runtime dependency `typia` `15.2.2`은 유지한다. 배포 패키지는 `ttsc`나 `@ttsc/*`에 의존하지 않는다. workspace의 `bun` export는 `src/index.ts`를 가리킨다. `prepack`이 money와 core의 `types`와 `bun`을 `dist`로 바꾸고 `postpack`이 되돌린다. `npm pack`은 패키지 preload가 `tools/`를 변환하지 않도록 manifest tool을 repo root에서 실행한다.

Dependabot은 `ttsc`, `@ttsc/*`, `typia`, `@typia/*`를 한 그룹 PR로 연다. typia 버전 번호는 ttsc와 맞추지 않는다. npm 업데이트는 workspace lockfile이 있는 root만 봐서 패키지 디렉터리의 중복 PR을 만들지 않는다.

## Bun `directory mismatch` 잡음

Bun `1.4.2`에서는 패키지 프로세스가 처음 변환된 import를 읽을 때 명령은 성공하면서 stderr에 아래 줄이 자주 찍혔다.

```text
Internal error: directory mismatch for directory "<repo>/packages/core/tsconfig.json", fd 3. You don't need to do anything, but this indicates a bug.
```

원인: `@ttsc/unplugin/bun-register`가 typia plugin을 준비할 때 ttsc(`lib/plugin/internal/load/loadProjectPlugins.js`)는 plugin descriptor를 `process.execPath`, 즉 여기서는 Bun으로 띄운 자식 프로세스에서 평가하고 `--tsconfig-override=<패키지 tsconfig>`를 넘긴다. Bun `1.4.2`는 `--tsconfig-override` 값이 무엇이든 이 internal error를 출력한다. override 자체는 정상 적용된다. 자식의 stderr가 그대로 전달되므로 `bun test`, `bun run`, CLI testkit 출력에 이 줄이 보인다. ttsc `0.36.2`도 같은 flag를 넘긴다. idlekit 코드가 원인이 아니며, 배포 패키지는 preload 없이 실행되므로 npm 패키지 사용자에게는 나타나지 않는다.

idlekit과 ttsc 없이 재현:

```sh
mkdir repro && cd repro
echo '{}' > tsconfig.json
echo 'console.log("hi")' > x.ts
bun --tsconfig-override=./tsconfig.json x.ts   # 1.4.2: hi 출력 후 internal error
```

2026-11-04 Linux x64에서 확인한 결과, Bun `1.4.2`는 매번 이 줄을 출력했고 `1.4.3`과 `1.4.4`는 `hi`만 출력한다. `1.4.4`에서는 `packages/cli`의 `bun src/main.ts --version`도 깨끗하고, `bunx @idlekit/cli@0.7.0 --version`은 `1.4.2`에서도 깨끗하다. upstream 보고인 [oven-sh/bun#22023](https://github.com/oven-sh/bun/issues/22023)은 그날 기준 아직 열려 있다. 그래서 개발 pin을 `1.4.4`로 둔다. 지원 런타임 하한은 이 줄이 무해한 `>=1.4.2`로 유지한다. conformance runner는 여전히 이 줄을 변환 실패로 보지 않는다.

## Fixture

`fixtures/toolchain/`은 게임 코드가 아니라 호환성 spike다.

| 검사 | 통과 | 실패 유도 |
|---|---|---|
| compiler | `compiler/`에서 `ttsc --noEmit` | `tsconfig.bad.json`은 nonzero |
| typia | emit된 validator가 `{count:2}`를 허용하고 `{count:"no"}`를 거절 | transformer 없는 raw `bun`은 오류 |
| Evidence | `quotaHost`와 `quotaIsDocumented`가 `docs/quota.md#quota`를 인용 | `@evidence`를 지우면 `[evidence/graph]` 실패 |
| Graph | `quoteBudget`에 대한 MCP `initialize`, `tools/list`, lookup, reverse trace | protocol `1999-01-01`과 빈 프로젝트는 성공이 아님 |
| Bun source | `bun-preload` bunfig가 validator를 실행 | `bun-nopreload`는 실패 |
| emit | plain `bun`이 생성된 JS를 실행하고 `typia.createValidate`는 대체됨 | 남은 `typia.createValidate`나 `@ttsc/*` import는 smoke 실패 |
| TSX | 로컬 `h` factory로 JSX를 변환한다 | React/OpenTUI import가 남으면 smoke가 실패한다 |

툴체인 fixture는 Evidence와 Graph를 따로 확인한다. `TC-03`이 저장소 `evidence:check`와 `evidence:smoke`를 추가한다. `TC-04`가 저장소 프로그램용 `graph:check`를 추가한다. `DX-01`이 `test:conformance`를 추가한다. `TC-05`가 `contracts:generate`와 `contracts:check`를 추가한다. [계약 생성](./contract-generation_ko.md)을 본다.

## Evidence 범위

Evidence와 inventory는 속일 의도가 없는 작성자의 drift를 잡는다. 인용 삭제, export 이름 변경, 더 이상 등록되거나 실행되지 않는 테스트, 잘못 붙인 requirement ID, 줄어든 baseline, 꺼진 rule이 대상이다. 정상 코드를 gate가 거부하면 gate의 버그다.

gate를 속이려고 작성한 테스트 코드에 대한 sandbox는 아니다. 테스트는 개발자 권한으로 실행된다. `node:vm`이나 `Reflect`로 코드를 평가하거나, detached process를 띄우거나, 자기 reporter 출력을 다시 쓸 수 있다. 이 경우는 테스트 소스 코드 리뷰가 담당한다. source lock은 최선 노력의 방어로 남기며 보안 경계가 아니다. 적대적인 테스트 코드를 전제로 한 지적은 `evidence:check`의 범위 밖이다.


2026-12-06 업데이트: 개발용 Bun pin을 `1.4.4`에서 보안 release인 `1.4.5`로 올린다. ttsc와 plugin은 `0.34.3`에서 `0.39.2`로, typia와 transitive `@typia/*` 패키지는 `15.2.2`에서 `15.5.0`으로 올린다. typia `15.5`는 `ttsc@>=0.38.0`을 peer로 둔다. TypeScript는 `7.0.2`를 유지한다. bundled Go는 darwin/arm64에서 `go1.27.4`다. Bun `1.4.5`에도 `node:module.registerHooks`가 없으므로 `tools/ttsx-under-node`는 유지한다. `engines.bun`은 `>=1.4.2`로 유지한다. 다시 생성한 contract는 기록된 typia 버전과 source hash만 바뀐다. schema 본문은 byte 단위로 같다. `examples/bench/perf-baseline.json`에는 이 변경의 CI 실행에서 얻은 Linux x64 Bun `1.4.5` 항목을 추가했다.

2026-11-04 업데이트: `directory mismatch` stderr 줄을 없애려고 개발용 Bun pin을 `1.4.2`에서 `1.4.4`로 올린다. `engines.bun`은 `>=1.4.2`로 유지한다. `bench:sim:check`는 같은 Bun 버전의 baseline끼리만 비교하므로 `examples/bench/perf-baseline.json`에 Linux x64 Bun `1.4.4` 항목을 추가했다. macOS arm64 항목은 아직 Bun `1.4.2`이므로 그 호스트에서 `bun run bench:sim:baseline`으로 갱신해야 한다.

2026-11-01 업데이트: ttsc와 plugin은 `0.34.3`, typia와 transitive `@typia/*` 패키지는 `15.2.2`를 사용한다. TypeScript는 `7.0.2`를 유지한다. 7.1은 dev build만 있다. ttsc `0.34`는 설치된 TypeScript 계열에서 compiler target을 고르므로 이 저장소는 계속 7.0으로 빌드한다. `@ttsc/<platform>-<arch>`의 bundled Go는 go1.27이다 (darwin/arm64에서 `go1.27.3`). typia `15.2` native plugin이 이 버전을 요구한다. `@ttsc/lint`가 이제 `ttsc` peer를 선언한다. 다시 생성한 contract는 기록된 typia 버전과 source hash만 바뀐다. schema 본문은 byte 단위로 같다.

2026-10-15 업데이트: ttsc와 plugin은 `0.32.1`, typia는 `15.1.0`을 사용하고 native Graph는 별도 `@ttsc/graph-<platform>-<arch>` 패키지에서 찾는다. 아래 날짜별 메모와 TC 검증 기록은 각 실행 당시 내용이다.

2026-10-08 업데이트: Bun `1.4.2`, CI·publish Node `26.11.1`, npm `12.2.0`을 사용한다. Zod, AJV, YAML과 Bun·Node 타입을 최신 release로 갱신했다. Gunshi와 공식 plugin, Clack, ttsc 계열, TypeScript는 이미 최신 버전이다. Graph의 `typia@^14.0.6` 범위에 맞춰 typia `14.0.6`을 유지한다. Windows 도구는 Bun의 `.exe` shim을 우선 사용한다. 아래 TC 검증 기록은 당시 버전으로 남긴다.

## TC-01 검증

아래 명령은 Bun `1.3.10`으로 실행했다. `ttsc version`은 `ttsc 0.30.4 (Version 7.0.2)`다. Fixture 입력 hash는 `933e8d6f6e411e2cfef0a4b5ce1a121cc8e00ad647c08d009c2cf632543f5b73`이다. Lockfile sha256은 `3b8640456614474f98e6faff990b85fe2e4274438c42f355ec689bfc278e7ab0`다.

| 명령 | Host | Exit |
|---|---|---|
| `bun run toolchain:doctor` | macOS arm64, Node v26.4.0, 묶인 Go go1.26.8 darwin/arm64, native ttsc sha256 `477cf09bd1d589139306c323dc4ff0971756e0d429f25bd1932a72a59c82e377` | 0 |
| `bun run toolchain:smoke` | macOS arm64, 같은 pin | 0 |
| `docker run --platform linux/amd64 node:22.23.3` 다음 `bun install --frozen-lockfile`과 `bun run toolchain:smoke` | Linux x64, Node v22.23.3, Bun 1.3.10, 묶인 Go go1.26.8 linux/amd64, native ttsc sha256 `381debbd898ef33b340cd04f2287056ec18c9cd4f94701c898803c879d61516c` | 0 |
| `bun tools/analysis-baseline-check.ts` | macOS arm64 | 0 |
| `bun run typecheck` | macOS arm64, `tsc` 7.0.2 | 0 |
| `bun run toolchain:prepare` | | 미실행 |
| `bun run test` | | 미실행 |
| `bun run build` | | 미실행 |

Smoke가 `ttsc prepare`의 cold/warm과 `ttsc cache paths --json`을 이미 실행한다. 단독 `toolchain:prepare` 스크립트는 실행하지 않았다. `docs:verify`, `compat:check`, `replay:verify`도 실행하지 않았다. 실행 중인 Bun이 `1.3.10`이 아니면 doctor는 exit 1이다.

## TC-02 검증

Host는 macOS arm64다. 명령은 `mise exec bun@1.3.10 -- bun ...`으로 실행해서 `PATH`의 Bun이 `1.3.10`이었다. `ttsc version`은 `ttsc 0.30.4 (Version 7.0.2)`다. Node는 `v26.4.0`이다. native ttsc sha256은 `477cf09bd1d589139306c323dc4ff0971756e0d429f25bd1932a72a59c82e377`이다. Lockfile sha256은 `3b8640456614474f98e6faff990b85fe2e4274438c42f355ec689bfc278e7ab0`이다. `packages/core/src/scenario/concreteValidator.ts` sha256은 `68b062b6d912c7a1d95f7f01e2d69f0bca6359b51c09281b0c781c12b5903581`이다. emit된 `packages/core/dist/scenario/concreteValidator.js` sha256은 `06a3ff6ab4610292b6b8df21ea11f4cfd544c2fdd00c2b7c652dd690cf9b2004`다. source map sha256은 `d6bd9afb93aa7659858963ab64f9cc940f1fbb967e7d210582eb5ef82724b8b4`다.

| 명령 | Exit |
|---|---|
| `bun run toolchain:doctor` | 0 |
| `bun run typecheck` | 0 |
| `bun run runtime:check` | 0 |
| `bun tools/analysis-baseline-check.ts` | 0 |
| `bun run transform:smoke` | 0 |
| `bun run test` | 0 (money 20, core 86, cli 115) |
| `bun run build` | 0 |
| `bun run install:smoke` | 0 |
| `bun run readme:smoke` | 0 |
| `bun run review:smoke` | 0 |
| `bun run compat:check` | 0 |
| `bun run replay:verify` | 0 |
| `bunx ttsc -p tsconfig.tools.json --noEmit` | 2 |
| `bunx ttsc -p tsconfig.examples.json --noEmit` | 2 |
| `bunx ttsc -p examples/plugins/tsconfig.json --noEmit` | 0 |
| `bun run build:bin` | 번들 전에 종료한다. `@opentui/core`는 standalone 실행 파일로 인라인할 수 없다 |
| Linux host | 미실행 |

`transform:smoke`가 validator 네 경로와 음성 검사를 기록한다. 기대한 nonzero도 통과다. `source-nopreload` 1, `check-type-error` 1 (`TS2322`), `generic-unresolved` 3 (`non-specified generic argument`). 나머지 smoke 행은 exit 0이다. repo 밖 published artifact 실행, `.d.ts` consumer `ttsc --noEmit`, sourcemap, shebang, lazy review marker, plugin load, cold/warm `ttsc prepare`가 여기 포함된다. `tsconfig.tools.json`과 `tsconfig.examples.json`은 목록용 프로그램이다. `TC-03`은 거기에 `@ttsc/lint` `enabled: false`를 넣어, host가 없는 Program에 저장소 evidence graph를 적용하지 않는다. `bun run build:bin`은 `@opentui/core`를 인라인할 수 없어서 standalone 실행 파일을 거절한다. Linux host는 그 변경에서 실행하지 않았다.

## TC-03 검증

Host는 macOS arm64다. 명령은 `mise exec bun@1.3.10 -- bun ...`으로 실행했다. `ttsc version`은 `ttsc 0.30.4 (Version 7.0.2)`다. `evidence:check`는 active 문서와 config의 sha256, 그리고 `tsconfig.evidence.json`에 대한 `ttsc cache paths --json`을 출력한다. `projectRoot`는 이 저장소다.

| 명령 | Exit |
|---|---|
| `bun run typecheck` | 0 |
| `bun run evidence:check` | 0 |
| `bun run evidence:smoke` | 0 (42행) |
| `bun run format:check` | 0 |
| `bun run runtime:check` | 0 |
| `bun tools/analysis-baseline-check.ts` | 0 |
| `packages/core`에서 `bun test src/scenario/concreteValidator.test.ts` | 0 (3 pass) |
| `bun run graph:check` | 이 변경에서는 미실행 (`TC-04`가 실행) |
| Linux host | 미실행 |

## TC-04 검증

Host는 macOS arm64다. 명령은 commit `3e16237ec6e5b3c9a5ab6e35e3bf962ab97eef9f`에서 `mise exec bun@1.3.10 -- bun ...`으로 실행했다. `@ttsc/graph`와 `ttsc`는 `0.30.4`다. MCP handshake는 protocol `2025-11-25`, server `ttsc-graph 0.30.4`다. 결과에 generation 식별자가 없어서 scratch fixture는 새 프로세스로 다시 확인했다. 같은 세션은 signature 수정 뒤 `quotaHost`를 `(): 4`로 보고했다. 입력 sha256: `tsconfig.graph.json` `f4c53cefd70090c4437eb4593d837fff966570400dfb663c3b16b4e68035928e`, `tools/graph-query.ts` `fb713ee8f165a5b3d502b3ce0753ad759cd81269f3ee125c846cc6bb1d995114`, `tools/graph-preflight.ts` `fe73e2c2a70a314085183d1054fcf46aba12d462c4982b6dc341071caaef953d`.

| 명령 | Exit |
|---|---|
| `bun run graph:check` | 0 |
| `bun run runtime:check` | 0 |
| `bun tools/analysis-baseline-check.ts` | 0 |
| `bun run typecheck` | 미실행 |
| `bun run format:check` | 미실행 |
| `bun run test` | 미실행 |
| Linux host | 미실행 |
| CI `graph:check` | 미실행 |

`graph:check`는 `runScenario`를 `packages/core/src/sim/simulator.ts:6`, `stepOnce`를 `packages/core/src/sim/step.ts:50`, `compileScenario`를 `packages/core/src/scenario/compile.ts:490`, `tickMoney`를 `packages/money/src/policy/tickMoney.ts:8`으로 풀었다. tour payload에도 그 `runScenario`와 `stepOnce` span이 있다. `runScenario`와 `stepOnce`는 실행 방향과 역방향 trace로 연결된다. `runScenario`의 역방향 trace는 `packages/cli/src`를 가리킨다. `createPlannerStrategy`는 `packages/core/src/sim/strategy/planner.ts:189`다. `stepOnce`까지의 path hop은 0이다. 호출은 `PlannerDeps`의 `d.stepOnce`이고, 기본값 `{ stepOnce }`는 `createPlannerStrategy` 선언에서 읽은 것이지 graph edge가 아니다. Scratch의 rename, signature 변경, `@evidence` target 변경은 보였다. 자세한 절차는 [개발 그래프](./development-graph_ko.md)에 있다.

`evidence:smoke`의 기대한 nonzero는 인용 삭제, 없는 anchor, 새 active 제목, 같은 cache에서 markdown 변경 후 review 만료, 인용한 함수 본문 변경 후 review 만료, 금지된 `@evidenceExclude`, 등록하지 않은 named test, 거짓 assertion, 빈 glob, 빈 Program, 승인 없는 coverage 축소, `format.severity` `"error"`다. 거짓 assertion은 `ttsc` exit 0이고 `bun test`는 nonzero다. Evidence는 assertion의 참을 판단하지 않는다. Inventory가 named test의 실제 실행을 확인한다. `singular`는 끄고, `evidence/documented`와 `evidence/todo`는 `fixtures/evidence/base`에만 켠다. 이 lint loader는 config 객체 하나만 받고, `files`로 `evidence/graph` 옵션을 따로 좁힐 수 없다.

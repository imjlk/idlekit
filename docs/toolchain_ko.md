# 툴체인 pin

English version: [toolchain.md](./toolchain.md)

`TC-01`은 개발 compiler host를 pin하고 패키지 check/emit 스크립트를 `tsc`에서 바꾸지 않는다. `TC-02`가 그 전환을 한다. 제품 런타임은 Bun이다. 여기의 Node와 Go는 launcher와 native plugin host이며 제품 런타임 지원이 아니다.

## Pin

| 패키지 | Pin | 이유 |
|---|---|---|
| `ttsc`, `@ttsc/lint`, `@ttsc/evidence`, `@ttsc/graph`, `@ttsc/unplugin` | `0.41.2` | Graph와 unplugin peer에 맞춘 같은 release 버전이다. |
| `typescript` | `7.1.2` | tooling용 npm `typescript`. `ttsc version`이 이 버전을 보고한다. 이 패키지를 설치해도 `ttsc`가 TypeScript 5 `tsc`로 돌아가지 않는다. |
| `typia` | `15.7.0` | `@ttsc/graph@0.41.2`의 `typia@^15.7.0` 범위 안이다. typia `15.7`는 `ttsc@>=0.41.0`을 peer로 둔다. core runtime dependency이기도 하다. |
| Bun | `1.4.5` | root `packageManager`. CI workflow도 같은 pin이다. 개발용 pin일 뿐이며 배포 패키지의 `engines.bun`은 계속 `>=1.4.2`다. `1.4.4` 이후로는 아래에 설명한 `directory mismatch` stderr 잡음이 나오지 않는다. |
| Node launcher | `>=22.15.0` | `ttsc@0.41.2`의 `engines.node`. CI smoke는 `26.11.1`을 쓴다. |
| Publish Node | `26.11.1` | release workflow. `publish:gate`와 패키지 prepack이 ttsc를 실행하므로 CI와 같은 Node다. |

`fixtures/toolchain/baseline.json`은 `265c6ed`의 읽기 전용 스냅샷이다 (`typescript` `^5.8.3`, typia `^9.7.2`, CI Bun `1.3.9`, ttsc 없음). `fixtures/toolchain/pins.json`이 이번 pin이다. `ttsc` 설치 실패를 `tsc`나 `tsx`로 다시 시도하지 않는다.

root `tsconfig.json`은 없다. root project는 `@ttsc/lint`를 자동으로 붙이고, 그 설정은 `TC-03`이다. 패키지 디렉터리의 `bunfig.toml`이 runtime과 `bun test` 모두에 `@ttsc/unplugin/bun-register`를 preload한다. preload는 프로세스 cwd만 보고 상위로 올라가지 않으므로 fixture의 `bunfig.toml`은 격리된다. 패키지 소스를 root에서 실행할 때는 `--preload @ttsc/unplugin/bun-register`를 붙인다. CLI testkit과 doctor의 source 재진입은 entry가 TypeScript이고 cwd가 repo root일 때 그 preload를 그대로 붙인다. `@idlekit/cli`의 `test` 스크립트는 CLI를 `ttsc`로 한 번만 `packages/cli/.test-bundle/`에 묶고 `IDLEKIT_CLI_ENTRY`를 설정해서, 스위트는 명령마다 프로그램을 다시 만들지 않고 그 JS를 실행한다. TypeScript entry를 `bun test`로 직접 실행하면 변환 비용이 그대로 든다. 패키지 timeout은 `90000`이고, 명령을 여러 번 띄우는 경우는 180초를 허용한다. 스크립트는 `bun test --parallel`로 CPU 코어마다 격리된 worker 하나씩 테스트 파일을 돌리고, `packages/cli/test-timings.json`을 읽어 가장 오래 걸리는 파일부터 시작한다. 파일이 추가되거나 비용이 크게 바뀌면 `--update-timings`로 이 파일을 갱신한다. 항목이 오래되었거나 없으면 시작 순서만 달라진다. 스위트 시간은 대부분 띄운 CLI 안의 시뮬레이션 작업이고 프로세스 시작(실행당 약 80ms)이 아니어서, 명령을 in-process로 옮기는 대신 파일을 나란히 실행한다. 오래 걸리는 `effectiveRunHash` 케이스는 한 파일이 전체를 붙잡지 않도록 `effective-run-hash*.test.ts` 네 파일로 나눴다. `replay:verify`, `kpi:report`, `docs:verify`는 `IDLEKIT_CLI_DIST=1`이고 `packages/cli/dist/main.js`가 있으면 그 파일을 실행한다. 아니면 `.test-bundle/main.js`를 재사용하고, 없으면 처음 한 번만 만든다. 번들 프로세스는 `--config`로 `tools/bundled-cli-bunfig.toml`을 가리켜 패키지 preload가 프로그램을 다시 만들지 않게 한다. `tools/ttsx-under-node`는 `lint.config.ts` 평가용 Node launcher로 남는다. 제품 런타임은 Bun이다.

CLI 실행, 하위 명령, 도움말, 자동완성, 오타 제안은 Gunshi를 사용한다. 위저드는 Clack을 사용하고 review 명령은 기본값이 Markdown인 보고서 alias다. Bunli, OpenTUI, React, 이미지 미리보기와 관련 override를 제거했다.

해결되지 않은 `T`의 `typia.validate<T>()`는 `ttsc` 오류다 (`non-specified generic argument`). `typiaStandardSchema<T>()`는 deprecated이며 `TypiaTransformMissingError`를 던진다. `typia.createValidate<Concrete>()`로 만든 함수를 `standardSchemaFromValidate()`에 넘긴다. `ConcreteQuota`, `validateConcreteQuota`, `concreteQuotaSchema`가 concrete probe다. emit된 JS가 `typia`를 import하므로 `@idlekit/core`의 runtime dependency `typia`는 유지한다. 배포 패키지는 `ttsc`나 `@ttsc/*`에 의존하지 않는다. workspace의 `bun` export는 `src/index.ts`를 가리킨다. `prepack`이 money와 core의 `types`와 `bun`을 `dist`로 바꾸고 `postpack`이 되돌린다. `npm pack`은 패키지 preload가 `tools/`를 변환하지 않도록 manifest tool을 repo root에서 실행한다.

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

2026-11-04 Linux x64에서 확인한 결과, Bun `1.4.2`는 매번 이 줄을 출력했고 `1.4.3`과 `1.4.4`는 `hi`만 출력한다. `1.4.4`에서는 `packages/cli`의 `bun src/main.ts --version`도 깨끗하고, `bunx @idlekit/cli@0.7.0 --version`은 `1.4.2`에서도 깨끗하다. upstream 보고인 [oven-sh/bun#22023](https://github.com/oven-sh/bun/issues/22023)은 그날 기준 아직 열려 있다. 그 뒤로 개발 pin은 `1.4.4` 이상을 유지한다. 지원 런타임 하한은 이 줄이 무해한 `>=1.4.2`로 유지한다. conformance runner는 여전히 이 줄을 변환 실패로 보지 않는다.

## Evidence 범위

Evidence와 inventory는 속일 의도가 없는 작성자의 drift를 잡는다. 인용 삭제, export 이름 변경, 더 이상 등록되거나 실행되지 않는 테스트, 잘못 붙인 requirement ID, 줄어든 baseline, 꺼진 rule이 대상이다. 정상 코드를 gate가 거부하면 gate의 버그다.

gate를 속이려고 작성한 테스트 코드에 대한 sandbox는 아니다. 테스트는 개발자 권한으로 실행된다. `node:vm`이나 `Reflect`로 코드를 평가하거나, detached process를 띄우거나, 자기 reporter 출력을 다시 쓸 수 있다. 이 경우는 테스트 소스 코드 리뷰가 담당한다. source lock은 최선 노력의 방어로 남기며 보안 경계가 아니다. 적대적인 테스트 코드를 전제로 한 지적은 `evidence:check`의 범위 밖이다.


2026-12-21 — ttsc와 플러그인 4개를 `0.41.2`로 올렸다. 컴파일러의 TypeScript 요구 사항인 `>=7.1.0`에 맞춰 `7.1.2`를 사용한다. Graph와 코어 런타임은 typia `15.7.0`을 사용한다.

2026-12-13 — 컴파일러와 lint, Evidence, Graph, 번들러 플러그인을 `0.40.1`로 올렸다. Graph가 `typia@^15.6.0`을 요구하므로 CLI 도구와 core 런타임 모두 `typia@15.6.0`을 쓴다. Bun은 `1.4.5`, TypeScript는 `7.0.2`를 유지한다.

2026-12-06 업데이트: 개발용 Bun pin을 `1.4.4`에서 보안 release인 `1.4.5`로 올린다. ttsc와 plugin은 `0.34.3`에서 `0.39.2`로, typia와 transitive `@typia/*` 패키지는 `15.2.2`에서 `15.5.0`으로 올린다. typia `15.5`는 `ttsc@>=0.38.0`을 peer로 둔다. TypeScript는 `7.0.2`를 유지한다. bundled Go는 darwin/arm64에서 `go1.27.4`다. Bun `1.4.5`에도 `node:module.registerHooks`가 없으므로 `tools/ttsx-under-node`는 유지한다. `engines.bun`은 `>=1.4.2`로 유지한다. 다시 생성한 contract는 기록된 typia 버전과 source hash만 바뀐다. schema 본문은 byte 단위로 같다. `examples/bench/perf-baseline.json`에는 이 변경의 CI 실행에서 얻은 Linux x64 Bun `1.4.5` 항목을 추가했다.

2026-11-04 업데이트: `directory mismatch` stderr 줄을 없애려고 개발용 Bun pin을 `1.4.2`에서 `1.4.4`로 올린다. `engines.bun`은 `>=1.4.2`로 유지한다. `bench:sim:check`는 같은 Bun 버전의 baseline끼리만 비교하므로 `examples/bench/perf-baseline.json`에 Linux x64 Bun `1.4.4` 항목을 추가했다. macOS arm64 항목은 아직 Bun `1.4.2`이므로 그 호스트에서 `bun run bench:sim:baseline`으로 갱신해야 한다.

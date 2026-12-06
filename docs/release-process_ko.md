# 릴리즈 운영 규약 (v1)

영문 기준 로드맵: [roadmap.md](./roadmap.md)
공개 저장소 운영 가이드: [public-repo-ops.md](./public-repo-ops.md)

v1 공식 지원 범위는 Bun `>=1.4.2`입니다. Node.js와 브라우저 런타임은 v1 호환성 계약에 포함하지 않습니다.

## 1) 기본 원칙

- 브레이킹 변경은 v1에서 지양하고 additive 변경 우선
- 출력 계약 변경 시 `docs/schemas/*`와 테스트를 동시에 갱신
- `idk` CLI/help/문서/스키마를 함께 동기화
- changelog/version/publish 흐름은 `sampo` 기준으로 관리

## 2) Sampo 워크플로우

초기화는 이미 저장소에 반영되어 있습니다.

- 설정 파일: [config.toml](../.sampo/config.toml)
- pending changeset: [.sampo/changesets](../.sampo/changesets)
- GitHub workflow: [release.yml](../.github/workflows/release.yml)

변경을 추가할 때:

```bash
bun run changeset:add
bun run publish:gate
bun run readme:smoke
bun run compat:check
```

### Changeset 작성 규칙

다음 조건이면 changeset이 필요합니다.

- `@idlekit/money`, `@idlekit/core`, `@idlekit/cli`의 동작/계약/출력/배포 산출물에 영향이 있는 변경
- 사용자 문서에서 안내하는 명령/흐름이 달라지는 변경
- changelog에 남겨야 하는 기능 추가, 수정, 운영 정책 변경

다음 조건이면 보통 changeset 없이 진행합니다.

- 문서 오탈자만 수정
- 내부 테스트만 추가
- 배포 패키지 동작이 바뀌지 않는 리팩토링

작성 형식:

```md
---
npm/@idlekit/cli: patch
---

Short user-facing summary.
```

팀 규칙:

- 패키지 키는 `npm/@idlekit/money`, `npm/@idlekit/core`, `npm/@idlekit/cli`만 사용
- bump 기준은 `patch=non-breaking fix/additive UX`, `minor=new additive capability`, `major=breaking change`
- 현재 운영 방침은 `당분간 major bump 금지`입니다. breaking 변경이 필요하면 바로 `major`로 올리지 말고 deprecation, additive 대안, 마이그레이션 문서를 먼저 준비한 뒤 별도 검토를 거칩니다.
- unrelated 변경은 한 changeset에 섞지 않음
- 본문은 changelog에 그대로 들어가므로 “사용자 영향” 위주로 작성
- `.sampo/changesets`에는 frontmatter가 있는 `*.md`만 두고, 보조 문서는 두지 않음

Bun 지원 하한 변경에는 [Bun 1.4.2 및 Gunshi 마이그레이션 안내](./bun-14-migration_ko.md)를 준비했습니다. 관리자는 이번 마이그레이션의 `minor` bump를 승인했습니다. 이 변경의 changeset, 마이그레이션 안내와 릴리즈 계획은 릴리즈 PR 승인 전에 검토해야 합니다.

검토 루틴:

```bash
bun run release:plan
```

성공 조건:

- front matter parse 성공
- 변경 패키지/버전 bump가 기대와 일치
- changeset 본문이 changelog 문장으로 그대로 읽힘

현재 브랜치에서 릴리즈 계산만 확인할 때:

```bash
bun run release:plan
```

`release:plan`은 changeset이 없는 경우도 informational 상태로 처리합니다. `.sampo/changesets`는 `.gitkeep`만 두고, 실제 changeset은 frontmatter가 있는 `*.md` 파일만 추가합니다.

실제 version/changelog 갱신:

```bash
bun run release:version
```

실제 publish:

```bash
bun run release:publish
```

publish dry-run:

```bash
bun run release:publish:dry-run
```

### GitHub 자동화 모델

`idlekit`은 개발/검증은 Bun-first로 유지하고, 릴리즈 시점 배포에만 npm을 사용합니다.

- CI와 로컬 개발: Bun
- registry publish: `npm publish`
- release orchestration: Sampo

관련 workflow:

- [release.yml](../.github/workflows/release.yml)

`main` push와 `publish=false` 수동 실행은 보류 중인 changeset에서 버전, changelog,
Bun workspace lockfile을 생성하고 Ready 상태의 `release/main` PR을 만들거나 갱신합니다.
브랜치 보호 설정과 관계없이 동작하며, changeset이 없으면 아무 작업도 하지 않습니다.
PR을 자동 머지하지 않습니다. `GITHUB_TOKEN`으로 push한 브랜치는 `pull_request` workflow를
시작하지 않으므로, PR 브랜치를 push한 뒤 `release/main`에 CI, Docs Verify, CodeQL을 직접 실행합니다.

고정한 Sampo action의 `release` 명령은 버전과 changelog만 변경하므로 PR 생성은
워크플로가 따로 수행합니다. `auto`는 배포로 이어질 수 있어 사용하지 않습니다.
준비 job에는 npm 인증 정보와 OIDC 권한을 주지 않습니다.

CI의 `changesets` job은 모든 pull request와 push에서 같은 고정 action(action 0.23.1,
sampo-core 0.22.0)을 `release`, `dry-run: true`로 실행합니다. Sampo는 dry-run에서 멈추기 전에
보류 중인 changeset을 모두 해석하므로, `.sampo/config.toml`에 `changesets.tags` 없이 쓴
`minor (Added)`처럼 prepare job이 거부할 changeset은 PR 검사에서 실패합니다.
publish job은 `publish:gate`의 `release:plan` 단계를 위해 같은 sampo-core 0.22.0으로 빌드된
`sampo@0.26.0` CLI를 설치합니다. 로컬에서도 이 버전으로 `bun run release:plan`을 실행하면
CI와 같은 규칙으로 changeset을 검증합니다. CLI pin과 action core가 어긋나면
`tools/ci-workflow.test.ts`가 실패합니다.

릴리즈 PR을 머지하면 배포됩니다. `main`에 push될 때마다 `plan` job
(`bun tools/release-registry.ts plan`)이 push한 커밋이 아직 `main`의 최신이고 npm에 없는
패키지 버전이 있을 때만 배포를 결정합니다. 패키지 버전은 머지된 릴리즈 PR만 바꾸므로, 이후
작업의 changeset이 보류 중이어도 그 버전의 배포를 막지 않습니다. 릴리즈 실행이 배포하기 전에
다른 PR이 들어오면 더 새 실행이 배포합니다. 다른 push는 이유를 로그에 남기고 배포를
건너뜁니다. npm `latest`보다 낮은 미배포 버전은 `latest`를 뒤로 옮기므로 실행을 실패시킵니다.
`publish=true` 수동 실행은 실패한 실행의 커밋이 아니라 현재 `main` 최신 커밋으로 다시 판단하며,
건너뛰는 대신 실패합니다. 업로드는 성공했지만
태그나 GitHub 릴리즈 생성이 실패한 경우처럼 npm에 모든 버전이 이미 있으면 재시도는 레지스트리
확인만 합니다. 빠진 태그나 GitHub 릴리즈는 직접 만듭니다.

`publish` job만 Node/npm과 대응하는 Sampo CLI를 설치하고 publish 게이트와
`readme:smoke`를 거쳐 `publish` 단계에 OIDC 권한을 줍니다. preflight 전과 실제 배포
직전에 커밋이 원격 `main`과 같은지 확인합니다. preflight는 CI와 같은 `TTSC_GO_CACHE_DIR`와
ttsc plugin cache를 사용하므로, typecheck가 차가운 Go cache에서 모든 plugin을 다시 빌드하지
않습니다. 이 job은 cache를 복원만 합니다. cache는 `main`에서 CI `typecheck` job이 쓰고, publish
job은 항목을 저장하지 않습니다.

publish job은 같은 커밋에서 CI가 이미 실행한 검사를 반복하지 않습니다. CI와 Docs Verify는
`main` push에서 Release와 함께 시작하므로 preflight는 `bun run publish:gate --reuse-ci`를
실행합니다. 먼저 배포할 패키지를 만들고 확인하는 단계 `build`, `install:smoke`,
`public:check`, `replay:verify`, `kpi:report`, `kpi:regress`, `release:plan`을 실행합니다.
그다음 선택한 커밋의 CI와 Docs Verify 실행을 최대 30분(`CI_EVIDENCE_WAIT_SEC`) 기다립니다.
이 저장소의 `.github/workflows/ci.yml` 또는 `.github/workflows/docs-verify.yml`에서 나온,
정확히 그 SHA에 대한 `main`의 `push` 실행만 인정합니다. pull request, 수동 실행, 다른
브랜치, 다른 커밋의 실행은 무시합니다. 각 실행은 `success`로 끝나야 하고, 재사용하는 단계를
실행한 job(`checks`, `typecheck`, `test`, `docs-verify`)도 성공해야 합니다. 그러면 그 실행이
`typecheck`, `runtime:check`, `generate:check`, `doctor:completions`, `test`,
`docs:verify`, `templates:check`를 대신합니다. 각 단계는 그 job에서 조건 없이 같은 명령으로
실행되며, 이 대응이 어긋나면 `tools/ci-evidence.test.ts`가 실패합니다. 실패하거나 취소된
실행, 또는 그 안의 실패한 job은 publish job을 실패시킵니다. 게이트는 그 검사를 로컬에서 다시
시도하지 않으므로 빨간 `main`은 배포되지 않습니다. 기다린 지 5분이 지나도 실행이 나타나지
않거나, 기한이 지나거나, GitHub API가 계속 실패하거나, 필요한 job이 없으면 게이트가 그 검사를
직접 실행합니다. 플래그 없는 `bun run publish:gate`는 항상 그렇게 합니다. 재사용할 수 없는
실행이 있어도 그 전에 나머지 실행을 기다리므로, 그중 하나가 빨갛게 끝나면 job이 실패합니다. `main`에 새 push가
들어오면 이전 CI 실행이 취소되고 이전 Release 실행은 실패하며, 새 실행이 배포합니다.
`publish=true` 수동 재시도도 현재 `main` 최신 커밋에 같은 규칙을 적용하므로, 실패하거나
취소된 CI 실행을 먼저 다시 실행합니다. CodeQL은 대응하는 게이트 단계가 없으므로 요구하지
않습니다. job의 `actions: read` 토큰은 preflight 단계에만 `CI_EVIDENCE_TOKEN`으로 전달되고,
게이트는 실행하는 모든 명령에서 이를 제거합니다. `readme:smoke`는 그 뒤에 실행합니다.

배포 후 `bun tools/release-registry.ts verify`가
레지스트리에 새 버전이 보일 때까지 기다린 뒤, 레지스트리 메타데이터의 `workspace:` 지정자를
거부하고, `PROVENANCE_EXEMPT`에 있는 로컬 첫 배포 버전을 제외한 모든 현재 버전의 provenance를
확인하고, 현재 버전을 npm에서 설치해
`idk --version`을 확인합니다.

`bun.lock`이 있고 npm Trusted Publishing을 사용할 수 있으면 Sampo는 Bun으로 패키지를 묶고
npm으로 배포할 수 있습니다. IdleKit은 CI와 로컬 모의 배포에서 패키징과 배포에 모두 npm을
사용합니다. publish job은 마지막 커밋을 확인한 뒤 이 경로를 선택하기 위해 `bun.lock`을
checkout 밖으로 옮깁니다. 성공하거나 실패한 뒤에는 `always()` 단계에서 원본 바이트를
복원합니다. 로컬 `release:publish` 명령도 잠금파일을 잠시 옮겼다가 복원합니다.
배포가 성공하면 Sampo가 버전 태그와 GitHub 릴리즈를 생성합니다.

저장소 Settings → Actions → General에서 GitHub Actions의 PR 생성을 허용해야 합니다.
`GITHUB_TOKEN`으로 만든 PR의 CI 실행은 관리자의 승인이 필요할 수 있습니다.
[GitHub 공식 안내](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow#triggering-a-workflow-from-a-workflow)를 참고하세요.

인증 정책:

- npm Trusted Publishing + GitHub OIDC만 사용하며, workflow는 npm 토큰을 전달하지 않음
- 이미 배포된 `@idlekit/*` 패키지는 2FA 필수이고 토큰 배포를 거부하므로, 첫 버전 이후 배포는 Release workflow로 진행
- 로컬 preflight와 dry run은 `NPM_CONFIG_USERCONFIG=/path/to/.npmrc` 방식 지원

npm에 아직 없는 패키지는 workflow를 신뢰하도록 설정할 수 없습니다. 첫 버전은 로컬에서 배포한 뒤, 다음 릴리즈 PR을 머지하기 전에 이 저장소와 `release.yml`로 Trusted Publishing을 설정합니다.

즉, 평소 개발에서 npm을 쓰는 게 아니라, GitHub release 경로에서만 npm publish를 호출합니다.

### 로컬 publish preflight

로컬 publish는 npm에 아직 없는 패키지의 첫 버전에만 사용합니다. 이미 배포된 패키지는 토큰 배포를 거부하므로 이후 버전은 Release workflow로 배포합니다.

토큰 파일은 저장소 밖에 두고, 필요할 때만 npm 설정 파일 경로를 넘기는 방식으로 가는 게 안전합니다.

```bash
cp .npmrc.publish.example .npmrc.publish.local
# .npmrc.publish.local 또는 기존 외부 .npmrc를 사용
NPM_CONFIG_USERCONFIG=$PWD/.npmrc.publish.local bun run release:publish:preflight
```

`release:publish:preflight`가 확인하는 항목:

1. `publish:gate` 통과
2. `readme:smoke` 통과
3. `npm whoami`, `npm ping` 성공
4. 새 버전이 하나 이상 있고, 미배포 패키지 버전이 npm `latest`보다 낮지 않은지. npm이 어떤 dist-tag로든, 또는 tag 없이 이미 가진 버전은 건너뜁니다. `latest`만이 아니라 패키지의 전체 버전 목록을 읽습니다

preflight, 배포, manifest 변환은 `tools/npm-publish-preflight.ts`, `tools/release-lockfile.ts`, `tools/package-manifest.ts`, `.github/workflows/release.yml` prepare job에 적힌 패키지만 다룹니다. 새 패키지는 먼저 이 목록에 추가합니다.

preflight가 통과하면 같은 npm 설정으로 배포합니다. 계정이 쓰기 작업에 2FA를 요구하면 npm이 OTP를 묻습니다. 예시 설정의 `provenance=true`는 CI에서만 지원되므로 로컬 배포에서는 provenance를 끕니다.

```bash
NPM_CONFIG_USERCONFIG=$PWD/.npmrc.publish.local NPM_CONFIG_PROVENANCE=false bun run release:publish
```

배포 후 Trusted Publisher를 등록하고 패키지를 2FA 필수, 토큰 배포 차단으로 설정합니다.

노트:

- 현재 설정은 `main`만 release branch로 취급합니다.
- feature branch에서 릴리즈 계산을 보고 싶어서 `release:plan`은 `SAMPO_RELEASE_BRANCH=main`을 강제로 넣었습니다.
- 릴리즈 PR을 머지한 `main` push가 배포합니다. 다른 push와 기본 수동 실행은 릴리즈 PR만 준비하고, `publish=true` 수동 실행은 실패한 배포의 재시도입니다.
- npm 인증은 배포 job의 `publish` 단계에만 전달하며, 나머지 install/build/check는 Bun으로 실행합니다.
- Sampo action은 `PATH`에 cargo-binstall이 없을 때만 설치하며, 그때 cargo-binstall `main` 브랜치의 설치 스크립트를 실행해 `releases/latest`를 내려받습니다. CI `changesets` job과 Release의 두 job은 먼저 `.github/actions/cargo-binstall`을 실행해 cargo-binstall 1.25.1을 내려받고 sha256을 확인하므로, 고정되지 않은 그 경로는 실행되지 않습니다. 버전과 두 digest는 그 파일에서 함께 올립니다.
- 그다음 cargo-binstall이 action 자신의 버전에 해당하는 `sampo-github-action` 바이너리를 `bruits/sampo` GitHub release에서 내려받습니다. `BINSTALL_STRATEGIES=crate-meta-data`는 quick-install mirror와 소스 빌드 fallback을 막고, `BINSTALL_DISABLE_TELEMETRY`는 설치 통계를 끕니다. 이 바이너리는 저장소가 checksum으로 고정하지 않으며, publish job은 이를 `contents: write`, `id-token: write` 권한으로 실행합니다. Sampo action 버전 변경은 배포 바이너리 변경으로 검토합니다.

## 3) 릴리즈 전 체크리스트

```bash
bun run typecheck
bun run runtime:check
bun run test
bun run build
bun run docs:verify:quick
bun run docs:verify
bun run templates:check
bun run install:smoke
bun run readme:smoke
bun run compat:check
bun run public:check
bun run replay:verify
bun run publish:gate
bun run release:plan
bun run bench:sim:check
bun run bench:sim:suite:check
bun run kpi:report
bun run kpi:regress
bun run release:dry-run
```

성공 기준:

- 회귀 게이트(`kpi:regress`) 통과
- artifact/output schema 테스트 통과
- `tmp/release-dry-run.json` 생성

## 4) 배포 산출물 확인

- workspace 패키지 tarball 생성 확인(`npm pack --json`)
- `@idlekit/money`, `@idlekit/core`, `@idlekit/cli` 버전 일관성 확인
- `packages/cli`의 bin 이름이 `idk`인지 확인
- `sampo release`가 package changelog/version을 정상 갱신했는지 확인

## 5) 문제 발생 시 triage

1. 계약 실패: schema/test 우선 수정, 문서 동기화
2. 성능 실패: bench 시나리오별 p95/RSS 확인 후 step/eventLog 정책 점검
3. KPI 회귀: `at7d/at30d/at90d`에서 `stallRatio/droppedRate/endNetWorth` 원인 분석
4. 재현성 실패: artifact `replay verify`로 drift 원인(runId/seed/scenarioHash/pluginDigest) 점검
5. release 계산 실패: `.sampo/config.toml`, pending changeset frontmatter, branch 설정을 먼저 확인

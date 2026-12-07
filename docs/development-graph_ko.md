# 개발 그래프

영어 버전: [development-graph.md](./development-graph.md)

`bun run graph:check`(`tools/graph-preflight.ts`)가 로컬 `ttsc-graph` 서버의 gate이고, `tools/graph-query.ts`가 조회 wrapper다. agent client에서 쓰려면 `.mcp.json.example`이나 `.codex/config.toml.example`을 프로젝트 로컬 설정으로 복사한다.

## 미관측

JSON/YAML 시나리오, shell과 package script, `packages/cli/src/plugin/load.ts`의 동적 플러그인 로드, `package.json` exports, bunfig preload는 checker 밖이다. 파일을 읽는다. 그래프 순위는 전체 테스트를 빼는 이유가 아니다.

의존성 주입으로 부르는 호출은 graph hop이 아니다. `createPlannerStrategy`는 `PlannerDeps`를 통해 `stepOnce`에 닿으므로 그 경로는 소스에서 확인한다.

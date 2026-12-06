# Development graph

Korean version: [development-graph_ko.md](./development-graph_ko.md)

The graph workflow is in [AGENTS.md](../AGENTS.md). `bun run graph:check` (`tools/graph-preflight.ts`) is the gate for the local `ttsc-graph` server, and `tools/graph-query.ts` is the query wrapper.

## Unobserved

The checker does not see JSON or YAML scenarios, shell and package scripts, dynamic plugin loads in `packages/cli/src/plugin/load.ts`, `package.json` exports, or bunfig preload. Those stay file reviews. Graph rank is not permission to skip the full test command.

A dependency-injected call is not a graph hop. `createPlannerStrategy` reaches `stepOnce` through `PlannerDeps`, so confirm that path in source.

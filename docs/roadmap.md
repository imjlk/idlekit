# Roadmap

Korean version: [roadmap_ko.md](./roadmap_ko.md)

This roadmap describes what must be true before public npm publish and what comes after the first public release.

## Pre-publish gate

Public publish stays blocked until `bun run release:publish:preflight` passes. It runs every step in `tools/publish-gate.ts`, then `readme:smoke` and the npm checks in `tools/npm-publish-preflight.ts`.

Product-level publish expectations:

- the personal scaffold flow works without plugins
- the Orbital Foundry example proves design tradeoff analysis
- docs explain both first-contact usage and serious design evaluation
- package landing pages stay consistent with the actual supported feature set

## v1 roadmap

### 1. Publish readiness

- keep English canonical docs and Korean `_ko` docs aligned
- keep Orbital Foundry as the main worked example
- keep release, pack, replay, and docs gates green

### 2. Design report polish

- improve `experience --format md`
- improve `compare` summaries for design tradeoffs
- add clearer decision hints to reports and KPI outputs

### 3. Real design library

- add more canonical game concepts with distinct design intent
- add more milestone conventions and worked tuning objectives
- extend session-pattern and perceived progression guidance

### 4. Post-v1 extensions

- stochastic gameplay models built on explicit seeded randomness
- richer automation/prestige examples
- more adapter/plugin examples for external consumers

## What not to expect in v1

- breaking public API churn
- major version bumps
- arbitrary calendar DSLs for sessions
- non-deterministic core behavior outside explicit seeded Monte Carlo paths
- Node.js or browser support as a product runtime
- a finished `breakEternity` engine
- Jev as a required publish gate

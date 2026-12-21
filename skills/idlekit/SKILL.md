---
name: idlekit
description: Deterministic idle/incremental game economy simulation, pacing evaluation, prestige tuning, bottom-up SKU/gacha LTV analysis, and TypeScript engine export via the idk CLI. Use when designing, balancing, optimizing, or exporting idle game economies.
---

# IdleKit Agentic Workflow Guide

Use `idk` (`@idlekit/cli`) for deterministic, closed-loop idle/incremental game balance engineering. Always pass `--format json` when calling `idk` from an agent so both normal outputs and CLI errors are machine-readable JSON.

## Built-in Models & Schemas

- `linear@1` (CLI built-in): single linear generator
- `exponential@1`: `docs/schemas/models/exponential.params.v1.schema.json`
- `prestige@1`: `docs/schemas/models/prestige.params.v1.schema.json`
- `multi-currency@1`: `docs/schemas/models/multi-currency.params.v1.schema.json`
- `production-chain@1`: `docs/schemas/models/production-chain.params.v1.schema.json`
- `stage-combat@1`: `docs/schemas/models/stage-combat.params.v1.schema.json`
  - Supports deterministic sector/wave combat, boss timer + Soft Rewind, optional `modules[]` (`buy.<moduleId>` actions with `unlockSector`), optional `tierMultipliers[]` step jumps, and optional `prestige` reset rules (`prestige.reset`).

Other key output schemas:
- `docs/schemas/ltv.output.schema.json`
- `docs/schemas/balance-checks.v1.schema.json`

## Closed-Loop Agentic Pipeline

1. **Validate scenario**:
   ```sh
   idk validate scenario.json --format json
   ```
2. **Simulate progression**:
   ```sh
   idk simulate scenario.json --duration 7200 --step 10 --format json
   ```
3. **Scan prestige cycle** (check `diagnostic.code === "OK"`; `NO_PRESTIGE_MODEL` or `NO_RESET_IN_SCAN` means 0-reset fallback):
   ```sh
   idk prestige-cycle scenario.json --scan 300..1800 --step 300 --horizon 7200 --objective pointsPerHour --format json
   ```
4. **Evaluate bottom-up SKU & gacha pity LTV** (every `horizons[].sku` entry includes `horizonDays`, `segments[]`, and `skuMix`):
   ```sh
   idk ltv scenario.json --horizons 30d,90d,180d --step 3600 --sku-catalog sku.json --format json
   ```
5. **Run live-bound balance gate** (use `"method": "metric"` with `metricId` paths like `simulate.endState.vars.sectorsCleared`, `simulate.prestige.count`, `experience.perceived.maxNoRewardGapSec`, `ltv.horizons[90d].monetization.cumulativeLtvPerUser` — no manual observation copying required):
   ```sh
   idk evaluate scenario.json --checks checks.json --format json
   ```
6. **Optimize, patch, verify, and export TypeScript in one closed loop**:
   ```sh
   idk optimize scenario.json --spec study.json --method ga --max-runs 40 \
     --out-scenario out/best-scenario.json \
     --checks checks.json \
     --export-ts out/economy.ts --tables design-tables.json --ts-name GAME_ECONOMY \
     --format json
   ```
7. **Standalone TypeScript / engine export**:
   ```sh
   idk export engine scenario.json --target ts --tables design-tables.json --ts-name GAME_ECONOMY --out economy.ts
   ```

## Exit Codes & JSON Error Envelope

- `0`: Command succeeded (and balance checks passed, if `--checks` was supplied).
- `1`: CLI usage, validation, or runtime error. When `--json` or `--error-format json` is passed, stderr emits a single JSON line:
  ```json
  {"ok":false,"error":{"code":"SCENARIO_INVALID","message":"...","hint":"..."}}
  ```
- `2`: Balance check gate failed (`--checks` triggered `--fail-on`).

Common `error.code` values: `CLI_USAGE`, `SCENARIO_INVALID`, `SCENARIO_READ_FAILED`, `UNKNOWN_STRATEGY`, `UNSUPPORTED_ENGINE`, `PLUGIN_DISABLED`, `REPLAY_ARTIFACT_INVALID`.

# Phaser 4 / TypeScript engine-params example

Korean version: [README_ko.md](./README_ko.md)

This example shows how a Phaser 4 / TypeScript game binds an `idlekit.engine-params` export into run-time economy code: skeleton upgrade costs, SOUL production, the CORE (Time Rewind prestige) multiplier and reset trigger, floor/wave scaling, and HUD text. It uses the [labyrinth-defense reference scenario](../../genres/labyrinth-defense-v1.json).

The code has no idlekit imports and no Phaser import. Phaser is not installed in idlekit, so the scene bridge only depends on small structural types (`SceneLike`, `HudTextLike`) that `Phaser.Scene` and `Phaser.GameObjects.Text` satisfy.

## Files

| Path | Purpose |
| --- | --- |
| `labyrinth.engine-params.json` | `idk export engine ../../genres/labyrinth-defense-v1.json --target generic` output |
| `labyrinth-economy-adapter.ts` | Reads the export's `parameters` list into a typed config and reproduces the `prestige@1` formulas with plain numbers |
| `scene-bridge-example.ts` | `LabyrinthEconomyBridge`: run state, `update(time, delta)` income tick, skeleton purchase, Time Rewind, HUD lines |
| `index.ts` | Re-exports both files and runs a headless demo loop |
| `labyrinth-economy-adapter.test.ts` | Checks the adapter against the scenario values and the model formulas |

## Regenerate the export

From the repository root:

```bash
bun run idk export engine examples/genres/labyrinth-defense-v1.json --target generic \
  --out examples/engine-integration/phaser/labyrinth.engine-params.json
```

The CLI has no `export-params` command; `export engine --target generic` writes the `idlekit.engine-params` format. `prestige@1` exports parameters as declared and derives no level table, so the adapter evaluates the curves itself.

## Run

```bash
bun examples/engine-integration/phaser/index.ts
bun test examples/engine-integration/phaser
```

The demo stands in for a Phaser scene loop. Every 100 ms it credits income, buys a skeleton level whenever it can, takes the Time Rewind when it is offered, and prints the HUD once per simulated minute. The first Time Rewind lands at 10 minutes and grants 16 CORE (x3.56).

## Use it in a Phaser 4 scene

Copy `labyrinth-economy-adapter.ts`, `scene-bridge-example.ts`, and `labyrinth.engine-params.json` into the game, then:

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
    this.economy.update(time, delta); // delta is in milliseconds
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

## What the adapter computes

| Helper | Formula |
| --- | --- |
| `skeletonCost(config, owned)` | `costBase * costGrowth^owned` |
| `skeletonBulkCost(config, owned, count)` | Sum of the next `count` level prices |
| `productionPerSec(config, level)` | `idleIncome + baseIncome * (growthRate^level - 1) / (growthRate - 1)`, compressed by the `pow` soft cap above `startsAt` |
| `coreMultiplier(config, points)` | `1 + multiplierPerPoint * points` (`additive`) |
| `soulPerSec(config, level, points)` | `productionPerSec * coreMultiplier`; seeded crits, drops, and crusade waves are not included |
| `coreGainFor(config, runWorth)` | `floor(scale * (runWorth / requirement)^exponent)`, zero below the requirement |
| `previewTimeRewind(config, state)` | Ready when the run lasted `minRunSec` and the gain is at least `minGain`; run worth is the wallet plus the price of levels bought since the last rewind |
| `applyTimeRewind(config, state)` | Sets `starterCash`, keeps `keepLevels`, and adds the gained CORE |
| `waveProfile(depth, wave)` | Enemy HP `1.42^(depth-1)`, damage `1.22^(depth-1)`, SOUL reward `1.32^(depth-1)`, each times `1 + 0.14 * (wave - 1)` where it applies; wave 5 is the boss wave |
| `hudSnapshot(config, state)` | Preformatted SOUL, income, next cost, CORE, and rewind status |

The floor/wave scaling constants are game-side combat numbers from the Lich Rich prototype. `export engine` does not carry them, so they live in `LICH_RICH_FLOOR_SCALING` and can be overridden per call.

Amounts are read as JavaScript numbers. That is exact enough for this economy's range; a game that grows past about `1e15` should swap in a big-number type.

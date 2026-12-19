/** Phaser 4 / TypeScript engine-params example: adapter, scene bridge, and a headless demo run. */
export * from "./labyrinth-economy-adapter";
export * from "./scene-bridge-example";

import params from "./labyrinth.engine-params.json" with { type: "json" };
import { LabyrinthEconomyBridge } from "./scene-bridge-example";
import type { EngineParamsDocument } from "./labyrinth-economy-adapter";

/**
 * Headless stand-in for a Phaser scene loop: buys a skeleton whenever it can,
 * takes the Time Rewind when offered, and prints the HUD once per simulated minute.
 *
 *   bun examples/engine-integration/phaser/index.ts
 */
export function runDemo(seconds = 1800, stepMs = 100): string[] {
  const bridge = new LabyrinthEconomyBridge(params as EngineParamsDocument);
  const lines: string[] = [];
  let rewinds = 0;
  for (let t = 0; t < seconds * 1000; t += stepMs) {
    bridge.update(t, stepMs);
    while (bridge.buySkeleton()) {
      // Buy greedily, like the scenario's scripted strategy.
    }
    if (bridge.timeRewind() > 0) rewinds += 1;
    if ((t + stepMs) % 60_000 === 0) {
      lines.push("[" + String((t + stepMs) / 60_000).padStart(2, " ") + "m] " + bridge.hudLines(1 + rewinds, 1).join(" | "));
    }
  }
  return lines;
}

if (import.meta.main) {
  for (const line of runDemo()) console.log(line);
}

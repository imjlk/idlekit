/**
 * Minimal Phaser 4 Scene bridge for the labyrinth economy.
 *
 * Phaser is not a dependency of idlekit, so the scene only relies on the small
 * structural types below. A real `Phaser.Scene` subclass satisfies them:
 *
 *   import Phaser from "phaser";
 *   import params from "./labyrinth.engine-params.json";
 *   import { LabyrinthEconomyBridge } from "./scene-bridge-example";
 *
 *   export class LabyrinthScene extends Phaser.Scene {
 *     private economy = new LabyrinthEconomyBridge(params);
 *     override update(time: number, delta: number): void {
 *       this.economy.update(time, delta);
 *       this.hud.setText(this.economy.hudLines());
 *     }
 *   }
 */
import {
  applyTimeRewind,
  hudSnapshot,
  loadLabyrinthConfig,
  skeletonCost,
  soulPerSec,
  waveProfile,
  type EngineParamsDocument,
  type HudSnapshot,
  type LabyrinthEconomyConfig,
  type LabyrinthRunState,
} from "./labyrinth-economy-adapter";

/** Shape of the HUD text object the bridge writes to (`Phaser.GameObjects.Text` fits). */
export type HudTextLike = { setText(value: string | string[]): unknown };

/** Shape a Phaser scene needs to host the bridge. */
export type SceneLike = {
  update?(time: number, delta: number): void;
};

export class LabyrinthEconomyBridge {
  readonly config: LabyrinthEconomyConfig;
  private state: LabyrinthRunState;

  constructor(params: EngineParamsDocument) {
    this.config = loadLabyrinthConfig(params);
    this.state = {
      runSec: 0,
      soul: this.config.initialSoul,
      level: 0,
      keptLevels: 0,
      corePoints: 0,
    };
  }

  get runState(): LabyrinthRunState {
    return this.state;
  }

  /** Call from `Scene.update(time, delta)`. `delta` is in milliseconds, as Phaser passes it. */
  update(_time: number, delta: number): void {
    const dt = Math.max(0, delta) / 1000;
    const gained = soulPerSec(this.config, this.state.level, this.state.corePoints) * dt;
    this.state = { ...this.state, runSec: this.state.runSec + dt, soul: this.state.soul + gained };
  }

  /** Buys one skeleton level when affordable. Returns false otherwise. */
  buySkeleton(): boolean {
    if (this.state.level >= this.config.generator.maxLevel) return false;
    const cost = skeletonCost(this.config, this.state.level);
    if (this.state.soul < cost) return false;
    this.state = { ...this.state, soul: this.state.soul - cost, level: this.state.level + 1 };
    return true;
  }

  /** Takes the Time Rewind when it is offered. Returns the CORE gained, or 0 when not ready. */
  timeRewind(): number {
    const before = this.state.corePoints;
    this.state = applyTimeRewind(this.config, this.state);
    return this.state.corePoints - before;
  }

  snapshot(): HudSnapshot {
    return hudSnapshot(this.config, this.state);
  }

  hudLines(depth = 1, wave = 1): string[] {
    const hud = this.snapshot();
    const profile = waveProfile(depth, wave);
    return [
      hud.soul + "  " + hud.soulPerSec,
      "LV " + hud.level + "  NEXT " + hud.nextCost + (hud.canBuy ? "" : " (locked)"),
      "CORE " + hud.corePoints + "  " + hud.coreMultiplier,
      hud.rewindReady ? "TIME REWIND +" + hud.rewindGain + " CORE" : "REWIND IN " + hud.rewindWaitSec + "s",
      "B" + profile.depth + " WAVE " + profile.wave + (profile.isBossWave ? " BOSS" : "") +
        "  HP x" + profile.enemyHpMultiplier.toFixed(2),
    ];
  }

  renderHud(text: HudTextLike, depth = 1, wave = 1): void {
    text.setText(this.hudLines(depth, wave));
  }
}

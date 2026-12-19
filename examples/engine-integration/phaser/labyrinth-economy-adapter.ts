/**
 * Phaser 4 / TypeScript binding for an `idlekit.engine-params` export.
 *
 * Source: `labyrinth.engine-params.json`, written by
 *   idk export engine examples/genres/labyrinth-defense-v1.json --target generic
 *
 * The file has no idlekit imports and no Phaser import. It reads the flat
 * `parameters` list of the export and reproduces the built-in `prestige@1`
 * generator formulas with plain numbers, so a Phaser game can price skeleton
 * levels, compute SOUL per second, and decide Time Rewind (CORE) resets from
 * the same numbers idlekit simulated.
 */

export type EngineParamEntry = Readonly<{
  key: string;
  type: string;
  value: string | number | boolean;
  encoding?: string;
}>;

/** The part of the `idlekit.engine-params` JSON this adapter reads. */
export type EngineParamsDocument = Readonly<{
  format: string;
  formatVersion: number;
  source?: Readonly<{ scenarioId?: string; scenarioHash?: string; cliVersion?: string }>;
  unit?: Readonly<{ code: string; symbol?: string }>;
  model: Readonly<{ id: string; version: number }>;
  initial?: Readonly<{ wallet?: string; vars?: Readonly<Record<string, unknown>> }>;
  parameters: readonly EngineParamEntry[];
}>;

export type SoftCapKind = "pow" | "sqrt" | "log";

export type StochasticDrop = Readonly<{ id: string; ratePerSec: number; rewardIncomeSec: number }>;
export type StochasticEvent = Readonly<{
  id: string;
  windowSec: number;
  chance: number;
  durationSec: number;
  incomeMultiplier: number;
}>;

export type LabyrinthEconomyConfig = Readonly<{
  unitCode: string;
  initialSoul: number;
  generator: Readonly<{
    idleIncome: number;
    baseIncome: number;
    growthRate: number;
    costBase: number;
    costGrowth: number;
    maxLevel: number;
    softCap: Readonly<{ kind: SoftCapKind; startsAt: number; strength: number }> | null;
    crit: Readonly<{ chance: number; multiplier: number }> | null;
    drops: readonly StochasticDrop[];
    events: readonly StochasticEvent[];
  }>;
  prestige: Readonly<{
    requirement: number;
    formula: Readonly<{ kind: "root" | "log10"; scale: number; exponent: number }>;
    multiplierPerPoint: number;
    multiplierMode: "additive" | "compound";
    minRunSec: number;
    minGain: number;
    starterCash: number;
    keepLevels: number;
  }>;
}>;

export class EngineParamsError extends Error {}

function entries(doc: EngineParamsDocument): Map<string, EngineParamEntry> {
  if (doc.format !== "idlekit.engine-params" && doc.format !== "idlekit.engine-params.extended") {
    throw new EngineParamsError(`Unsupported export format: ${String(doc.format)}`);
  }
  if (doc.model.id !== "prestige") {
    throw new EngineParamsError(`Expected the prestige model, got ${doc.model.id}`);
  }
  return new Map(doc.parameters.map((entry) => [entry.key, entry]));
}

function readNumber(map: Map<string, EngineParamEntry>, key: string, fallback?: number): number {
  const entry = map.get(key);
  if (entry === undefined) {
    if (fallback !== undefined) return fallback;
    throw new EngineParamsError(`Missing parameter ${key}`);
  }
  const value = typeof entry.value === "number" ? entry.value : Number(entry.value);
  if (!Number.isFinite(value)) throw new EngineParamsError(`Parameter ${key} is not a finite number`);
  return value;
}

function readString(map: Map<string, EngineParamEntry>, key: string, fallback: string): string {
  const entry = map.get(key);
  return entry === undefined ? fallback : String(entry.value);
}

function readJson<T>(map: Map<string, EngineParamEntry>, key: string): T[] {
  const entry = map.get(key);
  if (entry === undefined) return [];
  const parsed: unknown = JSON.parse(String(entry.value));
  return Array.isArray(parsed) ? (parsed as T[]) : [];
}

/** Reads the export into a typed config. Throws `EngineParamsError` on a missing or malformed value. */
export function loadLabyrinthConfig(doc: EngineParamsDocument): LabyrinthEconomyConfig {
  const map = entries(doc);
  const hasSoftCap = map.has("generator.softCap.kind");
  const softCapKind = readString(map, "generator.softCap.kind", "pow");
  const formulaKind = readString(map, "prestige.formula.kind", "root");
  const mode = readString(map, "prestige.multiplierMode", "additive");
  return {
    unitCode: doc.unit?.code ?? "SOUL",
    initialSoul: Number(doc.initial?.wallet ?? 0),
    generator: {
      idleIncome: readNumber(map, "generator.idleIncome", 0),
      baseIncome: readNumber(map, "generator.baseIncome", 1),
      growthRate: readNumber(map, "generator.growthRate", 1.07),
      costBase: readNumber(map, "generator.costBase", 10),
      costGrowth: readNumber(map, "generator.costGrowth", 1.15),
      maxLevel: readNumber(map, "generator.maxLevel", Number.POSITIVE_INFINITY),
      softCap: hasSoftCap
        ? {
            kind: softCapKind === "log" || softCapKind === "sqrt" ? softCapKind : "pow",
            startsAt: readNumber(map, "generator.softCap.startsAt"),
            strength: readNumber(map, "generator.softCap.strength", softCapKind === "log" ? 1 : 0.5),
          }
        : null,
      crit: map.has("generator.stochastic.crit.chance")
        ? {
            chance: readNumber(map, "generator.stochastic.crit.chance"),
            multiplier: readNumber(map, "generator.stochastic.crit.multiplier", 1),
          }
        : null,
      drops: readJson<StochasticDrop>(map, "generator.stochastic.drops"),
      events: readJson<StochasticEvent>(map, "generator.stochastic.events"),
    },
    prestige: {
      requirement: readNumber(map, "prestige.requirement", 1e6),
      formula: {
        kind: formulaKind === "log10" ? "log10" : "root",
        scale: readNumber(map, "prestige.formula.scale", 1),
        exponent: readNumber(map, "prestige.formula.exponent", 0.5),
      },
      multiplierPerPoint: readNumber(map, "prestige.multiplierPerPoint", 0.1),
      multiplierMode: mode === "compound" ? "compound" : "additive",
      minRunSec: readNumber(map, "prestige.minRunSec", 0),
      minGain: readNumber(map, "prestige.minGain", 1),
      starterCash: readNumber(map, "prestige.starterCash", 0),
      keepLevels: readNumber(map, "prestige.keepLevels", 0),
    },
  };
}

/** Sum of `first * growth^i` for i in [0, count). */
function geometricSum(growth: number, count: number): number {
  if (count <= 0) return 0;
  if (growth === 1) return count;
  return (growth ** count - 1) / (growth - 1);
}

/** Price of one skeleton level when `owned` levels are already bought: `costBase * costGrowth^owned`. */
export function skeletonCost(config: LabyrinthEconomyConfig, owned: number): number {
  return config.generator.costBase * config.generator.costGrowth ** Math.max(0, owned);
}

/** Price of `count` levels bought from `owned`. */
export function skeletonBulkCost(config: LabyrinthEconomyConfig, owned: number, count: number): number {
  const g = config.generator;
  return g.costBase * g.costGrowth ** Math.max(0, owned) * geometricSum(g.costGrowth, count);
}

/** Total price of all `level` bought levels (idlekit's invested value). */
export function investedSoul(config: LabyrinthEconomyConfig, level: number): number {
  return skeletonBulkCost(config, 0, level);
}

function applySoftCap(config: LabyrinthEconomyConfig, raw: number): number {
  const cap = config.generator.softCap;
  if (cap === null || !(raw > cap.startsAt)) return raw;
  const ratio = raw / cap.startsAt;
  if (cap.kind === "log") return cap.startsAt * (1 + cap.strength * Math.log(ratio));
  const exponent = cap.kind === "sqrt" ? 0.5 : cap.strength;
  return cap.startsAt * ratio ** exponent;
}

/** Production per second at `level`, after the soft cap and before the CORE multiplier. */
export function productionPerSec(config: LabyrinthEconomyConfig, level: number): number {
  const g = config.generator;
  const raw = g.idleIncome + g.baseIncome * geometricSum(g.growthRate, Math.max(0, level));
  return applySoftCap(config, raw);
}

/** CORE multiplier for a total of `points`: `1 + perPoint * points` (additive) or `(1 + perPoint)^points`. */
export function coreMultiplier(config: LabyrinthEconomyConfig, points: number): number {
  const p = config.prestige;
  if (p.multiplierMode === "compound") return (1 + p.multiplierPerPoint) ** Math.max(0, points);
  return 1 + p.multiplierPerPoint * Math.max(0, points);
}

/** SOUL per second credited to the wallet: production times the CORE multiplier. Crits, drops, and waves are not included. */
export function soulPerSec(config: LabyrinthEconomyConfig, level: number, corePoints: number): number {
  return productionPerSec(config, level) * coreMultiplier(config, corePoints);
}

/** CORE points a Time Rewind at run worth `measure` grants. Zero below the requirement. */
export function coreGainFor(config: LabyrinthEconomyConfig, measure: number): number {
  const p = config.prestige;
  if (!(measure >= p.requirement)) return 0;
  const ratio = measure / p.requirement;
  const raw =
    p.formula.kind === "log10"
      ? p.formula.scale * (Math.log10(ratio) + 1)
      : p.formula.scale * ratio ** p.formula.exponent;
  return Math.floor(raw);
}

/** Runtime state of one labyrinth run, as the game keeps it. */
export type LabyrinthRunState = Readonly<{
  /** Seconds since the current run (since the last Time Rewind) started. */
  runSec: number;
  soul: number;
  level: number;
  /** Levels kept through the last Time Rewind. Their price does not count toward this run's worth. */
  keptLevels: number;
  corePoints: number;
}>;

/** This run's net worth: the wallet plus the price of the levels bought since the last Time Rewind. */
export function runWorth(config: LabyrinthEconomyConfig, state: LabyrinthRunState): number {
  const kept = Math.min(state.keptLevels, state.level);
  return state.soul + skeletonBulkCost(config, kept, state.level - kept);
}

export type TimeRewindPreview = Readonly<{
  ready: boolean;
  runWorth: number;
  gainedCore: number;
  nextCorePoints: number;
  nextMultiplier: number;
  /** Seconds left on `minRunSec`; 0 when the time gate is open. */
  waitSec: number;
}>;

/** Whether a Time Rewind (prestige reset) is offered now, and what it would grant. */
export function previewTimeRewind(config: LabyrinthEconomyConfig, state: LabyrinthRunState): TimeRewindPreview {
  const p = config.prestige;
  const worth = runWorth(config, state);
  const gained = coreGainFor(config, worth);
  const waitSec = Math.max(0, p.minRunSec - state.runSec);
  const nextCorePoints = state.corePoints + gained;
  return {
    ready: waitSec === 0 && gained >= p.minGain,
    runWorth: worth,
    gainedCore: gained,
    nextCorePoints,
    nextMultiplier: coreMultiplier(config, nextCorePoints),
    waitSec,
  };
}

/** Applies a Time Rewind: starter cash, kept levels, and the new CORE total. Returns the state unchanged when not ready. */
export function applyTimeRewind(config: LabyrinthEconomyConfig, state: LabyrinthRunState): LabyrinthRunState {
  const preview = previewTimeRewind(config, state);
  if (!preview.ready) return state;
  return {
    runSec: 0,
    soul: config.prestige.starterCash,
    level: Math.min(config.prestige.keepLevels, state.level),
    keptLevels: Math.min(config.prestige.keepLevels, state.level),
    corePoints: preview.nextCorePoints,
  };
}

/**
 * Game-side floor and wave scaling. `idlekit export engine` does not carry combat
 * numbers, so these are the Lich Rich prototype defaults and can be overridden.
 */
export type FloorWaveScaling = Readonly<{
  wavesPerFloor: number;
  enemyHpDepthGrowth: number;
  enemyDamageDepthGrowth: number;
  soulRewardDepthGrowth: number;
  waveStep: number;
}>;

export const LICH_RICH_FLOOR_SCALING: FloorWaveScaling = {
  wavesPerFloor: 5,
  enemyHpDepthGrowth: 1.42,
  enemyDamageDepthGrowth: 1.22,
  soulRewardDepthGrowth: 1.32,
  waveStep: 0.14,
};

export type WaveProfile = Readonly<{
  depth: number;
  wave: number;
  isBossWave: boolean;
  enemyHpMultiplier: number;
  enemyDamageMultiplier: number;
  soulRewardMultiplier: number;
}>;

/** Enemy HP, damage, and SOUL reward multipliers for wave `wave` on floor `depth` (both start at 1). */
export function waveProfile(
  depth: number,
  wave: number,
  scaling: FloorWaveScaling = LICH_RICH_FLOOR_SCALING,
): WaveProfile {
  const d = Math.max(1, Math.floor(depth));
  const w = Math.min(scaling.wavesPerFloor, Math.max(1, Math.floor(wave)));
  const waveScale = 1 + (w - 1) * scaling.waveStep;
  return {
    depth: d,
    wave: w,
    isBossWave: w === scaling.wavesPerFloor,
    enemyHpMultiplier: scaling.enemyHpDepthGrowth ** (d - 1) * waveScale,
    enemyDamageMultiplier: scaling.enemyDamageDepthGrowth ** (d - 1),
    soulRewardMultiplier: scaling.soulRewardDepthGrowth ** (d - 1) * waveScale,
  };
}

/** Compact HUD number: 950, 12.4K, 5.62M, 1.00B, ... */
export function formatAmount(value: number): string {
  const units = ["", "K", "M", "B", "T", "Qa", "Qi"];
  let v = value;
  let i = 0;
  while (Math.abs(v) >= 1000 && i < units.length - 1) {
    v /= 1000;
    i += 1;
  }
  const digits = i === 0 ? 0 : Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2;
  return `${v.toFixed(digits)}${units[i] ?? ""}`;
}

export type HudSnapshot = Readonly<{
  soul: string;
  soulPerSec: string;
  level: number;
  nextCost: string;
  canBuy: boolean;
  corePoints: number;
  coreMultiplier: string;
  rewindReady: boolean;
  rewindGain: number;
  rewindWaitSec: number;
}>;

/** Values a Phaser HUD can print as-is. */
export function hudSnapshot(config: LabyrinthEconomyConfig, state: LabyrinthRunState): HudSnapshot {
  const cost = skeletonCost(config, state.level);
  const rewind = previewTimeRewind(config, state);
  const atMax = state.level >= config.generator.maxLevel;
  return {
    soul: `${formatAmount(state.soul)} ${config.unitCode}`,
    soulPerSec: `${formatAmount(soulPerSec(config, state.level, state.corePoints))}/s`,
    level: state.level,
    nextCost: atMax ? "MAX" : formatAmount(cost),
    canBuy: !atMax && state.soul >= cost,
    corePoints: state.corePoints,
    coreMultiplier: `x${coreMultiplier(config, state.corePoints).toFixed(2)}`,
    rewindReady: rewind.ready,
    rewindGain: rewind.gainedCore,
    rewindWaitSec: Math.ceil(rewind.waitSec),
  };
}

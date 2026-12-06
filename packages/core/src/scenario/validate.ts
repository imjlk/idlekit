import { createNumberEngine, parseMoney } from "@idlekit/money";
import type { ZodType } from "zod";
import type { StandardIssue, StandardResult, StandardSchema } from "./standardSchema";
import type { ScenarioV1 } from "./types";

export { TypiaTransformMissingError, typiaStandardSchema } from "./typiaTransformMissing";
export {
  standardResultFromValidation,
  standardSchemaFromValidate,
  type StandardIssue,
  type StandardResult,
  type StandardSchema,
} from "./standardSchema";

export function zodStandardSchema<T>(schema: ZodType<T>): StandardSchema<T> {
  return {
    "~standard": {
      validate(input) {
        const parsed = schema.safeParse(input);
        if (parsed.success) {
          return { success: true, value: parsed.data };
        }

        const issues: StandardIssue[] = parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
          expected: issue.code,
          value: input,
        }));

        return { success: false, issues };
      },
    },
  };
}

function pushIssue(issues: StandardIssue[], message: string, path?: string, value?: unknown): void {
  issues.push({ message, path, value });
}

function isFiniteNumber(x: unknown): x is number {
  return typeof x === "number" && Number.isFinite(x);
}

function validateRate01(
  issues: StandardIssue[],
  value: unknown,
  path: string,
  fieldLabel: string,
): void {
  if (!isFiniteNumber(value) || value < 0 || value > 1) {
    pushIssue(issues, `${fieldLabel} must be a finite number in [0, 1]`, path, value);
  }
}

function isRecord(input: unknown): input is Record<string, unknown> {
  return typeof input === "object" && input !== null;
}

const DESIGN_INTENTS = new Set([
  "frequent-progression",
  "scale-fantasy",
  "strategic-optimization",
]);

const SESSION_PATTERN_IDS = new Set([
  "always-on",
  "short-bursts",
  "twice-daily",
  "offline-heavy",
  "weekend-marathon",
]);

function validateEngineMetadata(issues: StandardIssue[], input: Record<string, unknown>): void {
  const engine = input.engine;
  if (engine === undefined) return;
  if (!isRecord(engine)) {
    pushIssue(issues, "engine must be an object when provided", "engine", engine);
    return;
  }
  if (typeof engine.name !== "string" || engine.name.trim().length === 0) {
    pushIssue(issues, "engine.name must be a non-empty string when provided", "engine.name", engine.name);
  }
  if (engine.version !== undefined && typeof engine.version !== "string") {
    pushIssue(issues, "engine.version must be a string when provided", "engine.version", engine.version);
  }
}

function validateUnitBlock(issues: StandardIssue[], input: Record<string, unknown>): void {
  const unit = input.unit;
  if (!isRecord(unit) || typeof unit.code !== "string" || unit.code.length === 0) {
    pushIssue(issues, "unit.code is required", "unit.code", unit);
  }
}

function validatePolicyBlock(issues: StandardIssue[], input: Record<string, unknown>): void {
  const policy = input.policy;
  if (!isRecord(policy) || (policy.mode !== "drop" && policy.mode !== "accumulate")) {
    pushIssue(issues, "policy.mode must be 'drop' or 'accumulate'", "policy.mode", policy);
  }
}

function validateModelBlock(issues: StandardIssue[], input: Record<string, unknown>): void {
  const model = input.model;
  if (!isRecord(model) || typeof model.id !== "string" || typeof model.version !== "number") {
    pushIssue(issues, "model.id(string) and model.version(number) are required", "model", model);
  }
}

function validateStrategyBlock(issues: StandardIssue[], input: Record<string, unknown>): void {
  const strategy = input.strategy;
  if (strategy == null) return;
  if (!isRecord(strategy) || typeof strategy.id !== "string") {
    pushIssue(issues, "strategy.id(string) is required", "strategy", strategy);
  }
}

function validateInitialBlock(issues: StandardIssue[], input: Record<string, unknown>): void {
  const initial = input.initial;
  if (!isRecord(initial)) {
    pushIssue(issues, "initial is required", "initial", initial);
    return;
  }

  const wallet = initial.wallet;
  if (
    !isRecord(wallet) ||
    typeof wallet.unit !== "string" ||
    typeof wallet.amount !== "string" ||
    wallet.amount.length === 0
  ) {
    pushIssue(
      issues,
      "initial.wallet requires unit(string), amount(string)",
      "initial.wallet",
      wallet,
    );
  }

  // A string t concatenates on each tick, and a non-finite t cannot advance.
  if (initial.t !== undefined && initial.t !== null && !isFiniteNumber(initial.t)) {
    pushIssue(issues, "initial.t must be a finite number when provided", "initial.t", initial.t);
  }

  validateInitialMoneyNotation(issues, initial);
}

const NOTATION_ENGINE = createNumberEngine();

/**
 * compileScenario parses these fields with parseMoney and two-letter alpha suffixes (`1.5aa`). Check the same
 * notation here so `validate` rejects what `simulate` rejects, such as the single-letter suffix `1K`. Only the
 * notation is checked: a value past one engine's range (`1e400`) is still valid for a big-number engine.
 */
function validateInitialMoneyNotation(issues: StandardIssue[], initial: Record<string, unknown>): void {
  const wallet = isRecord(initial.wallet) ? initial.wallet : {};
  const prestige = isRecord(initial.prestige) ? initial.prestige : {};
  const fields: [string, unknown][] = [
    ["initial.wallet.amount", wallet.amount],
    ["initial.wallet.bucket", wallet.bucket],
    ["initial.maxMoneyEver", initial.maxMoneyEver],
    ["initial.prestige.points", prestige.points],
    ["initial.prestige.multiplier", prestige.multiplier],
  ];
  for (const [path, value] of fields) {
    // compileScenario skips empty optional fields; an empty or non-string wallet amount is reported above.
    if (typeof value !== "string" || value.length === 0) continue;
    try {
      parseMoney(NOTATION_ENGINE, value, { unit: { code: "_" }, suffix: { kind: "alphaInfinite", minLen: 2 } });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      pushIssue(
        issues,
        `${path} must be a decimal, scientific or two-letter suffix amount such as 1500, 1.5e3 or 1.5aa (${reason})`,
        path,
        value,
      );
    }
  }
}

function validateClockBlock(issues: StandardIssue[], input: Record<string, unknown>): void {
  const clock = input.clock;
  if (!isRecord(clock) || typeof clock.stepSec !== "number" || !(clock.stepSec > 0)) {
    pushIssue(issues, "clock.stepSec(number > 0) is required", "clock.stepSec", clock);
    return;
  }

  const durationSec = clock.durationSec;
  const untilExpr = clock.untilExpr;
  const hasDuration = typeof durationSec === "number";
  const hasUntilExpr = typeof untilExpr === "string" && untilExpr.trim().length > 0;

  if (hasDuration && !(durationSec > 0)) {
    pushIssue(issues, "clock.durationSec must be > 0 when provided", "clock.durationSec", durationSec);
  }
  if (!hasDuration && !hasUntilExpr) {
    pushIssue(
      issues,
      "clock requires at least one stop condition: durationSec or untilExpr",
      "clock",
      clock,
    );
  }
}

function validateSimEventLog(issues: StandardIssue[], eventLog: Record<string, unknown>): void {
  if (eventLog.enabled !== undefined && typeof eventLog.enabled !== "boolean") {
    pushIssue(
      issues,
      "sim.eventLog.enabled must be boolean when provided",
      "sim.eventLog.enabled",
      eventLog.enabled,
    );
  }
  if (eventLog.maxEvents !== undefined) {
    if (
      typeof eventLog.maxEvents !== "number" ||
      !Number.isInteger(eventLog.maxEvents) ||
      eventLog.maxEvents < 0
    ) {
      pushIssue(
        issues,
        "sim.eventLog.maxEvents must be an integer >= 0 when provided",
        "sim.eventLog.maxEvents",
        eventLog.maxEvents,
      );
    }
  }
}

function validateSimOfflineDecay(issues: StandardIssue[], decay: Record<string, unknown>): void {
  if (decay.kind !== "none" && decay.kind !== "linear") {
    pushIssue(
      issues,
      "sim.offline.decay.kind must be 'none' or 'linear'",
      "sim.offline.decay.kind",
      decay.kind,
    );
  }

  if (decay.floorRatio !== undefined) {
    if (
      typeof decay.floorRatio !== "number" ||
      !Number.isFinite(decay.floorRatio) ||
      decay.floorRatio < 0 ||
      decay.floorRatio > 1
    ) {
      pushIssue(
        issues,
        "sim.offline.decay.floorRatio must be a number in [0, 1] when provided",
        "sim.offline.decay.floorRatio",
        decay.floorRatio,
      );
    }
  }
}

function validateSimOffline(issues: StandardIssue[], offline: Record<string, unknown>): void {
  if (offline.maxSec !== undefined) {
    if (typeof offline.maxSec !== "number" || !Number.isFinite(offline.maxSec) || offline.maxSec < 0) {
      pushIssue(
        issues,
        "sim.offline.maxSec must be a finite number >= 0 when provided",
        "sim.offline.maxSec",
        offline.maxSec,
      );
    }
  }

  if (offline.overflowPolicy !== undefined) {
    if (offline.overflowPolicy !== "clamp" && offline.overflowPolicy !== "reject") {
      pushIssue(
        issues,
        "sim.offline.overflowPolicy must be 'clamp' or 'reject' when provided",
        "sim.offline.overflowPolicy",
        offline.overflowPolicy,
      );
    }
  }

  if (offline.decay !== undefined) {
    const decay = offline.decay;
    if (!isRecord(decay)) {
      pushIssue(issues, "sim.offline.decay must be an object when provided", "sim.offline.decay", decay);
      return;
    }
    validateSimOfflineDecay(issues, decay);
  }

  if (offline.actions !== undefined) validateOfflineActions(issues, offline.actions);
}

const OFFLINE_ACTION_CATEGORIES = new Set(["buy", "prestige", "grant", "custom"]);
const OFFLINE_ACTORS = new Set(["player", "automation"]);

function validateOfflineActions(issues: StandardIssue[], actions: unknown): void {
  if (!isRecord(actions)) {
    pushIssue(issues, "sim.offline.actions must be an object when provided", "sim.offline.actions", actions);
    return;
  }
  const mode = actions.mode;
  if (mode !== "legacy-all" && mode !== "none" && mode !== "allow") {
    pushIssue(
      issues,
      "sim.offline.actions.mode must be 'legacy-all', 'none', or 'allow'",
      "sim.offline.actions.mode",
      mode,
    );
    return;
  }
  if (mode !== "allow") return;
  const categories = actions.categories;
  if (
    !Array.isArray(categories) ||
    categories.length === 0 ||
    categories.some((item) => typeof item !== "string" || !OFFLINE_ACTION_CATEGORIES.has(item))
  ) {
    pushIssue(
      issues,
      "sim.offline.actions.categories must list buy, prestige, grant, or custom when mode is allow",
      "sim.offline.actions.categories",
      categories,
    );
  }
  if (actions.actors !== undefined) {
    const actors = actions.actors;
    if (!Array.isArray(actors) || actors.some((item) => typeof item !== "string" || !OFFLINE_ACTORS.has(item))) {
      pushIssue(
        issues,
        "sim.offline.actions.actors must list player or automation when provided",
        "sim.offline.actions.actors",
        actors,
      );
    }
  }
}

function validateSimBlock(issues: StandardIssue[], input: Record<string, unknown>): void {
  const sim = input.sim;
  if (sim === undefined) return;
  if (!isRecord(sim)) {
    pushIssue(issues, "sim must be an object when provided", "sim", sim);
    return;
  }

  if (sim.eventLog !== undefined) {
    const eventLog = sim.eventLog;
    if (!isRecord(eventLog)) {
      pushIssue(issues, "sim.eventLog must be an object when provided", "sim.eventLog", eventLog);
    } else {
      validateSimEventLog(issues, eventLog);
    }
  }

  if (sim.offline !== undefined) {
    const offline = sim.offline;
    if (!isRecord(offline)) {
      pushIssue(issues, "sim.offline must be an object when provided", "sim.offline", offline);
    } else {
      validateSimOffline(issues, offline);
    }
  }
}

function validateDesignBlock(issues: StandardIssue[], input: Record<string, unknown>): void {
  const design = input.design;
  if (design === undefined) return;
  if (!isRecord(design)) {
    pushIssue(issues, "design must be an object when provided", "design", design);
    return;
  }

  if (design.intent !== undefined && !DESIGN_INTENTS.has(String(design.intent))) {
    pushIssue(
      issues,
      "design.intent must be 'frequent-progression', 'scale-fantasy', or 'strategic-optimization'",
      "design.intent",
      design.intent,
    );
  }

  if (design.sessionPattern !== undefined) {
    const sessionPattern = design.sessionPattern;
    if (!isRecord(sessionPattern)) {
      pushIssue(
        issues,
        "design.sessionPattern must be an object when provided",
        "design.sessionPattern",
        sessionPattern,
      );
      return;
    }

    if (!SESSION_PATTERN_IDS.has(String(sessionPattern.id))) {
      pushIssue(
        issues,
        "design.sessionPattern.id must be one of always-on, short-bursts, twice-daily, offline-heavy, weekend-marathon",
        "design.sessionPattern.id",
        sessionPattern.id,
      );
    }
    if (
      sessionPattern.days !== undefined &&
      (typeof sessionPattern.days !== "number" || !Number.isInteger(sessionPattern.days) || sessionPattern.days <= 0)
    ) {
      pushIssue(
        issues,
        "design.sessionPattern.days must be a positive integer when provided",
        "design.sessionPattern.days",
        sessionPattern.days,
      );
    }
  }
}

function validateMonetizationRetention(issues: StandardIssue[], retention: Record<string, unknown>): void {
  const d1 = retention.d1;
  const d7 = retention.d7;
  const d30 = retention.d30;
  const d90 = retention.d90;
  if (d1 !== undefined) validateRate01(issues, d1, "monetization.retention.d1", "monetization.retention.d1");
  if (d7 !== undefined) validateRate01(issues, d7, "monetization.retention.d7", "monetization.retention.d7");
  if (d30 !== undefined) validateRate01(issues, d30, "monetization.retention.d30", "monetization.retention.d30");
  if (d90 !== undefined) validateRate01(issues, d90, "monetization.retention.d90", "monetization.retention.d90");
  if (
    isFiniteNumber(d1) &&
    isFiniteNumber(d7) &&
    isFiniteNumber(d30) &&
    isFiniteNumber(d90) &&
    !(d1 >= d7 && d7 >= d30 && d30 >= d90)
  ) {
    pushIssue(
      issues,
      "monetization.retention must satisfy d1 >= d7 >= d30 >= d90",
      "monetization.retention",
      retention,
    );
  }
  if (retention.longTailDailyDecay !== undefined) {
    if (!isFiniteNumber(retention.longTailDailyDecay) || retention.longTailDailyDecay < 0) {
      pushIssue(
        issues,
        "monetization.retention.longTailDailyDecay must be a finite number >= 0",
        "monetization.retention.longTailDailyDecay",
        retention.longTailDailyDecay,
      );
    }
  }
}

function validateMonetizationRevenue(issues: StandardIssue[], revenue: Record<string, unknown>): void {
  if (revenue.payerConversion !== undefined) {
    validateRate01(
      issues,
      revenue.payerConversion,
      "monetization.revenue.payerConversion",
      "monetization.revenue.payerConversion",
    );
  }
  if (revenue.platformFeeRate !== undefined) {
    validateRate01(
      issues,
      revenue.platformFeeRate,
      "monetization.revenue.platformFeeRate",
      "monetization.revenue.platformFeeRate",
    );
  }
  if (revenue.grossMarginRate !== undefined) {
    validateRate01(
      issues,
      revenue.grossMarginRate,
      "monetization.revenue.grossMarginRate",
      "monetization.revenue.grossMarginRate",
    );
  }
  if (revenue.arppuDaily !== undefined) {
    if (!isFiniteNumber(revenue.arppuDaily) || revenue.arppuDaily < 0) {
      pushIssue(
        issues,
        "monetization.revenue.arppuDaily must be a finite number >= 0",
        "monetization.revenue.arppuDaily",
        revenue.arppuDaily,
      );
    }
  }
  if (revenue.adArpDau !== undefined) {
    if (!isFiniteNumber(revenue.adArpDau) || revenue.adArpDau < 0) {
      pushIssue(
        issues,
        "monetization.revenue.adArpDau must be a finite number >= 0",
        "monetization.revenue.adArpDau",
        revenue.adArpDau,
      );
    }
  }
  if (revenue.progressionRevenueLift !== undefined) {
    if (!isFiniteNumber(revenue.progressionRevenueLift) || revenue.progressionRevenueLift < 0) {
      pushIssue(
        issues,
        "monetization.revenue.progressionRevenueLift must be a finite number >= 0",
        "monetization.revenue.progressionRevenueLift",
        revenue.progressionRevenueLift,
      );
    }
  }
  if (revenue.progressionLogSpan !== undefined) {
    if (!isFiniteNumber(revenue.progressionLogSpan) || revenue.progressionLogSpan <= 0) {
      pushIssue(
        issues,
        "monetization.revenue.progressionLogSpan must be a finite number > 0",
        "monetization.revenue.progressionLogSpan",
        revenue.progressionLogSpan,
      );
    }
  }
}

function validateMonetizationUncertainty(issues: StandardIssue[], uncertainty: Record<string, unknown>): void {
  if (uncertainty.enabled !== undefined && typeof uncertainty.enabled !== "boolean") {
    pushIssue(
      issues,
      "monetization.uncertainty.enabled must be boolean when provided",
      "monetization.uncertainty.enabled",
      uncertainty.enabled,
    );
  }
  if (
    uncertainty.draws !== undefined &&
    (typeof uncertainty.draws !== "number" || !Number.isInteger(uncertainty.draws) || uncertainty.draws <= 0)
  ) {
    pushIssue(
      issues,
      "monetization.uncertainty.draws must be a positive integer when provided",
      "monetization.uncertainty.draws",
      uncertainty.draws,
    );
  }
  if (uncertainty.seed !== undefined && !isFiniteNumber(uncertainty.seed)) {
    pushIssue(
      issues,
      "monetization.uncertainty.seed must be a finite number when provided",
      "monetization.uncertainty.seed",
      uncertainty.seed,
    );
  }
  if (uncertainty.quantiles !== undefined) {
    if (!Array.isArray(uncertainty.quantiles) || uncertainty.quantiles.length === 0) {
      pushIssue(
        issues,
        "monetization.uncertainty.quantiles must be a non-empty number array when provided",
        "monetization.uncertainty.quantiles",
        uncertainty.quantiles,
      );
    } else {
      for (const [idx, q] of uncertainty.quantiles.entries()) {
        if (!isFiniteNumber(q) || q <= 0 || q >= 1) {
          pushIssue(
            issues,
            "quantile must be in (0, 1)",
            `monetization.uncertainty.quantiles.${idx}`,
            q,
          );
        }
      }
    }
  }
  if (uncertainty.sigma !== undefined) {
    const sigma = uncertainty.sigma;
    if (!isRecord(sigma)) {
      pushIssue(
        issues,
        "monetization.uncertainty.sigma must be an object when provided",
        "monetization.uncertainty.sigma",
        sigma,
      );
    } else {
      const sigmaFields: Array<keyof typeof sigma> = ["retention", "conversion", "arppu", "ad"];
      for (const field of sigmaFields) {
        const v = sigma[field];
        if (v === undefined) continue;
        if (!isFiniteNumber(v) || v < 0) {
          pushIssue(
            issues,
            `${String(field)} sigma must be a finite number >= 0`,
            `monetization.uncertainty.sigma.${String(field)}`,
            v,
          );
        }
      }
    }
  }
  if (uncertainty.correlation !== undefined) {
    const corr = uncertainty.correlation;
    if (!isRecord(corr)) {
      pushIssue(
        issues,
        "monetization.uncertainty.correlation must be an object when provided",
        "monetization.uncertainty.correlation",
        corr,
      );
    } else {
      const corrFields: Array<keyof typeof corr> = [
        "retentionConversion",
        "retentionArppu",
        "retentionAd",
        "conversionArppu",
        "conversionAd",
        "arppuAd",
      ];
      for (const field of corrFields) {
        const v = corr[field];
        if (v === undefined) continue;
        if (!isFiniteNumber(v) || v < -1 || v > 1) {
          pushIssue(
            issues,
            `${String(field)} correlation must be a finite number in [-1, 1]`,
            `monetization.uncertainty.correlation.${String(field)}`,
            v,
          );
        }
      }
    }
  }
}

function validateMonetizationBlock(issues: StandardIssue[], input: Record<string, unknown>): void {
  const monetization = input.monetization;
  if (monetization === undefined) return;
  if (!isRecord(monetization)) {
    pushIssue(issues, "monetization must be an object when provided", "monetization", monetization);
    return;
  }

  if (monetization.cohorts !== undefined) {
    const cohorts = monetization.cohorts;
    if (!isRecord(cohorts)) {
      pushIssue(issues, "monetization.cohorts must be an object when provided", "monetization.cohorts", cohorts);
    } else if (cohorts.baseUsers !== undefined) {
      if (typeof cohorts.baseUsers !== "number" || !Number.isInteger(cohorts.baseUsers) || cohorts.baseUsers <= 0) {
        pushIssue(
          issues,
          "monetization.cohorts.baseUsers must be a positive integer when provided",
          "monetization.cohorts.baseUsers",
          cohorts.baseUsers,
        );
      }
    }
  }

  if (monetization.retention !== undefined) {
    const retention = monetization.retention;
    if (!isRecord(retention)) {
      pushIssue(
        issues,
        "monetization.retention must be an object when provided",
        "monetization.retention",
        retention,
      );
    } else {
      validateMonetizationRetention(issues, retention);
    }
  }

  if (monetization.revenue !== undefined) {
    const revenue = monetization.revenue;
    if (!isRecord(revenue)) {
      pushIssue(issues, "monetization.revenue must be an object when provided", "monetization.revenue", revenue);
    } else {
      validateMonetizationRevenue(issues, revenue);
    }
  }

  if (monetization.acquisition !== undefined) {
    const acquisition = monetization.acquisition;
    if (!isRecord(acquisition)) {
      pushIssue(
        issues,
        "monetization.acquisition must be an object when provided",
        "monetization.acquisition",
        acquisition,
      );
    } else if (acquisition.cpi !== undefined) {
      if (!isFiniteNumber(acquisition.cpi) || acquisition.cpi < 0) {
        pushIssue(
          issues,
          "monetization.acquisition.cpi must be a finite number >= 0",
          "monetization.acquisition.cpi",
          acquisition.cpi,
        );
      }
    }
  }

  if (monetization.uncertainty !== undefined) {
    const uncertainty = monetization.uncertainty;
    if (!isRecord(uncertainty)) {
      pushIssue(
        issues,
        "monetization.uncertainty must be an object when provided",
        "monetization.uncertainty",
        uncertainty,
      );
    } else {
      validateMonetizationUncertainty(issues, uncertainty);
    }
  }
}

function validateAnalysisBlock(issues: StandardIssue[], input: Record<string, unknown>): void {
  const analysis = input.analysis;
  if (analysis === undefined) return;
  if (!isRecord(analysis)) {
    pushIssue(issues, "analysis must be an object when provided", "analysis", analysis);
    return;
  }
  if (analysis.experience === undefined) return;

  const experience = analysis.experience;
  if (!isRecord(experience)) {
    pushIssue(
      issues,
      "analysis.experience must be an object when provided",
      "analysis.experience",
      experience,
    );
    return;
  }

  if (experience.series !== undefined && experience.series !== "money" && experience.series !== "netWorth") {
    pushIssue(
      issues,
      "analysis.experience.series must be 'money' or 'netWorth'",
      "analysis.experience.series",
      experience.series,
    );
  }
  if (
    experience.draws !== undefined &&
    (typeof experience.draws !== "number" || !Number.isInteger(experience.draws) || experience.draws <= 0)
  ) {
    pushIssue(
      issues,
      "analysis.experience.draws must be a positive integer when provided",
      "analysis.experience.draws",
      experience.draws,
    );
  }
  if (experience.quantiles !== undefined) {
    if (!Array.isArray(experience.quantiles) || experience.quantiles.length === 0) {
      pushIssue(
        issues,
        "analysis.experience.quantiles must be a non-empty array when provided",
        "analysis.experience.quantiles",
        experience.quantiles,
      );
    } else {
      for (let i = 0; i < experience.quantiles.length; i += 1) {
        validateRate01(
          issues,
          experience.quantiles[i],
          `analysis.experience.quantiles.${i}`,
          "analysis.experience quantile",
        );
      }
    }
  }
}

function normalizeSchemaIssues(result: unknown): StandardIssue[] {
  if (!result || typeof result !== "object") return [{ message: "Schema returned invalid result" }];

  const r = result as any;
  if (typeof r.success === "boolean") {
    return r.success ? [] : (Array.isArray(r.issues) ? r.issues : [{ message: "Schema validation failed" }]);
  }

  if (Array.isArray(r.issues)) {
    return r.issues;
  }

  return [{ message: "Schema returned invalid result shape" }];
}

function validateBaseScenario(input: unknown): StandardResult<ScenarioV1> {
  const issues: StandardIssue[] = [];
  if (!isRecord(input)) {
    return {
      success: false,
      issues: [{ path: "$", message: "Scenario must be an object", value: input }],
    };
  }

  if (input.schemaVersion !== 1) {
    pushIssue(issues, "schemaVersion must be 1", "schemaVersion", input.schemaVersion);
  }

  validateEngineMetadata(issues, input);
  validateUnitBlock(issues, input);
  validatePolicyBlock(issues, input);
  validateModelBlock(issues, input);
  validateStrategyBlock(issues, input);
  validateInitialBlock(issues, input);
  validateClockBlock(issues, input);
  validateSimBlock(issues, input);
  validateDesignBlock(issues, input);
  validateMonetizationBlock(issues, input);
  validateAnalysisBlock(issues, input);

  if (issues.length > 0) return { success: false, issues };
  return { success: true, value: input as ScenarioV1 };
}

export function validateScenarioV1(
  input: unknown,
  registry?: import("./registry").ModelRegistry,
  strategyRegistry?: import("../sim/strategy/registry").StrategyRegistry,
): Readonly<{ ok: boolean; scenario?: ScenarioV1; issues: StandardIssue[] }> {
  const stage1 = validateBaseScenario(input);
  if (!stage1.success) {
    return { ok: false, issues: stage1.issues };
  }

  const scenario = stage1.value;
  const issues: StandardIssue[] = [];

  if (registry) {
    const mf = registry.get(scenario.model.id, scenario.model.version);
    if (!mf) {
      issues.push({
        path: "model",
        message: `Model not found in registry: ${scenario.model.id}@${scenario.model.version}`,
      });
    } else {
      if (mf.paramsSchema) {
        const result = mf.paramsSchema["~standard"].validate(scenario.model.params);
        for (const issue of normalizeSchemaIssues(result)) {
          issues.push({ ...issue, path: issue.path ? `model.params.${issue.path}` : "model.params" });
        }
      }

      if (mf.varsSchema) {
        const result = mf.varsSchema["~standard"].validate(scenario.initial.vars);
        for (const issue of normalizeSchemaIssues(result)) {
          issues.push({ ...issue, path: issue.path ? `initial.vars.${issue.path}` : "initial.vars" });
        }
      }
    }
  }

  if (strategyRegistry && scenario.strategy) {
    const factory = strategyRegistry.get(scenario.strategy.id);
    if (!factory) {
      issues.push({ path: "strategy", message: `Unknown strategy: ${scenario.strategy.id}` });
    } else if (factory.paramsSchema) {
      const params = scenario.strategy.params ?? factory.defaultParams ?? {};
      const result = factory.paramsSchema["~standard"].validate(params);
      for (const issue of normalizeSchemaIssues(result)) {
        issues.push({ ...issue, path: issue.path ? `strategy.params.${issue.path}` : "strategy.params" });
      }
    }
  }

  return {
    ok: issues.length === 0,
    scenario: issues.length === 0 ? scenario : undefined,
    issues,
  };
}

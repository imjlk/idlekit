import {
  compileScenario,
  createNumberEngine,
  type ModelRegistry,
  type ScenarioV1,
  type SimState,
} from "@idlekit/core";

export const ENGINE_PARAMS_FORMAT = "idlekit.engine-params";
/** Older importers dispatch on format alone. Give extended documents an explicit discriminator. */
export const ENGINE_PARAMS_EXTENDED_FORMAT = "idlekit.engine-params.extended";
export const ENGINE_PARAMS_FORMAT_VERSION = 1;
export const ENGINE_PARAMS_SCHEMA_REF = "docs/schemas/engine-params.v1.schema.json";

export type EngineParamType = "amount" | "number" | "integer" | "boolean" | "string";

export type EngineParameter = Readonly<{
  /** Path inside `scenario.model.params`, interpreted using the document's parameterKeyFormat. */
  key: string;
  type: EngineParamType;
  /** Amounts stay decimal strings so a value past the float64 range survives the export. */
  value: string | number | boolean;
  /** Explicit structured JSON payload; absent on genuine strings, including JSON-looking strings. */
  encoding?: "json";
  role?: "income" | "cost" | "growth" | "other";
}>;

export type EngineCurve = Readonly<{
  id: string;
  kind: "geometric" | "linear";
  /** State variable the curve is indexed by, for example `owned`. */
  variable: string;
  /** Value at variable 0, as a decimal string. */
  base: string;
  /** Geometric ratio per step of the variable. */
  growth?: number;
  /** Linear increase per step of the variable, as a decimal string. */
  perUnit?: string;
  /** Human-readable formula with the variable as `n`. */
  formula: string;
}>;

export type EngineLevelRow = Readonly<{
  level: number;
  /** Price of the next unit at this level. */
  cost: string;
  /** Sum of every price from level 0 to this level, exclusive. */
  totalCost: string;
  /** Income per second at this level at prestige multiplier 1. Runtimes multiply it by the live multiplier. */
  incomePerSec: string;
}>;

export type EngineParamsV1 = Readonly<{
  format: typeof ENGINE_PARAMS_FORMAT | typeof ENGINE_PARAMS_EXTENDED_FORMAT;
  formatVersion: typeof ENGINE_PARAMS_FORMAT_VERSION;
  source: Readonly<{
    scenarioId?: string;
    title?: string;
    scenarioHash: string;
    cliVersion: string;
  }>;
  unit: Readonly<{ code: string; symbol?: string }>;
  model: Readonly<{ id: string; version: number }>;
  clock: Readonly<{ stepSec: number; durationSec?: number; untilExpr?: string }>;
  /** idlekit money policy. Engines may ignore it; `idk import scenario` restores it. */
  policy: Readonly<{ mode: "drop" | "accumulate"; maxLogGap?: number }>;
  /** Strategy of the design-time run. Engines may ignore it; `idk import scenario` restores it. */
  strategy?: Readonly<{ id: string; params?: unknown }>;
  initial: Readonly<{
    t: number;
    wallet: string;
    walletBucket?: string;
    maxMoneyEver?: string;
    vars: unknown;
    prestige: Readonly<{ count: number; points: string; multiplier: string }>;
  }>;
  /** Omitted for dotted keys. JSON Pointer preserves literal dots and empty property names. */
  parameterKeyFormat?: "json-pointer";
  parameters: readonly EngineParameter[];
  curves: readonly EngineCurve[];
  levels?: Readonly<{
    variable: string;
    actionId: string;
    rows: readonly EngineLevelRow[];
  }>;
  /** ScenarioV1 sections engines do not read. Engines may ignore them; `idk import scenario` restores them. */
  scenarioSections?: EngineScenarioSections;
  notes: readonly string[];
}>;

export const ENGINE_SCENARIO_SECTIONS = ["engine", "design", "constraints", "analysis", "monetization", "sim", "outputs"] as const;

export type EngineScenarioSections = Readonly<
  Partial<Pick<ScenarioV1, (typeof ENGINE_SCENARIO_SECTIONS)[number]>> & {
    meta?: Readonly<Pick<NonNullable<ScenarioV1["meta"]>, "description" | "tags">>;
  }
>;

/** Copy the scenario sections the engine document has no field for, or `undefined` when there are none. */
function scenarioSections(scenario: ScenarioV1): EngineScenarioSections | undefined {
  const out: Record<string, unknown> = {};
  const meta = {
    ...(scenario.meta?.description !== undefined ? { description: scenario.meta.description } : {}),
    ...(scenario.meta?.tags !== undefined ? { tags: [...scenario.meta.tags] } : {}),
  };
  if (Object.keys(meta).length > 0) out.meta = meta;
  for (const key of ENGINE_SCENARIO_SECTIONS) {
    if (scenario[key] !== undefined) out[key] = structuredClone(scenario[key]);
  }
  return Object.keys(out).length > 0 ? (out as EngineScenarioSections) : undefined;
}

const LINEAR_DEFAULTS = {
  incomePerSec: "1",
  buyCostBase: "10",
  buyCostGrowth: 1.15,
  buyIncomeDelta: "1",
} as const;

const LINEAR_PARAM_META: Readonly<Record<keyof typeof LINEAR_DEFAULTS, { type: EngineParamType; role: EngineParameter["role"] }>> = {
  incomePerSec: { type: "amount", role: "income" },
  buyCostBase: { type: "amount", role: "cost" },
  buyCostGrowth: { type: "number", role: "growth" },
  buyIncomeDelta: { type: "amount", role: "income" },
};

/** Trim float noise such as `18.816000000000003` without changing a value that needs all digits. */
export function formatEngineNumber(value: number): string {
  if (!Number.isFinite(value)) throw new Error(`Non-finite value cannot be exported: ${value}`);
  if (Object.is(value, -0)) return "0";
  return String(Number(value.toPrecision(15)));
}

function isRecord(input: unknown): input is Record<string, unknown> {
  return input !== null && typeof input === "object" && !Array.isArray(input);
}

function asRecord(input: unknown): Record<string, unknown> {
  return isRecord(input) ? input : {};
}

function inferType(value: unknown): EngineParamType {
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  if (typeof value === "string" && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim())) return "amount";
  return "string";
}

function hasLiteralNames(record: Record<string, unknown>): boolean {
  return Object.keys(record).some(key => key === "" || key.includes("."));
}

function encodeParameter(key: string, value: unknown): EngineParameter {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return { key, type: inferType(value), value };
  }
  return { key, type: "string", encoding: "json", value: JSON.stringify(value) };
}

function flattenParams(input: unknown, format: EngineParamsV1["parameterKeyFormat"], prefix = ""): EngineParameter[] {
  const out: EngineParameter[] = [];
  const record = asRecord(input);
  for (const key of Object.keys(record).sort()) {
    const value = record[key];
    const path = format === "json-pointer"
      ? `${prefix}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`
      : (prefix ? `${prefix}.${key}` : key);
    const children = asRecord(value);
    if (Object.keys(children).length > 0 && (format === "json-pointer" || !hasLiteralNames(children))) {
      out.push(...flattenParams(value, format, path));
    } else if (value !== undefined) {
      out.push(encodeParameter(path, value));
    }
  }
  return out;
}

/** Decode only explicitly tagged JSON. Legacy and JSON-looking string values stay strings. */
export function decodeEngineParameter(param: EngineParameter): unknown {
  if (param.encoding === undefined) return param.value;
  if (param.encoding !== "json" || param.type !== "string" || typeof param.value !== "string") throw new Error(`Invalid JSON encoding for parameter ${param.key}`);
  let value: unknown;
  try { value = JSON.parse(param.value); }
  catch { throw new Error(`Invalid JSON payload for parameter ${param.key}`); }
  if (value !== null && typeof value !== "object") throw new Error(`JSON parameter ${param.key} must contain an array, object or null`);
  return value;
}

function linearParameters(params: unknown, format: EngineParamsV1["parameterKeyFormat"]): { resolved: typeof LINEAR_DEFAULTS; parameters: EngineParameter[] } {
  const raw = asRecord(params);
  const resolved = {
    incomePerSec: String(raw.incomePerSec ?? LINEAR_DEFAULTS.incomePerSec),
    buyCostBase: String(raw.buyCostBase ?? LINEAR_DEFAULTS.buyCostBase),
    buyCostGrowth: Number(raw.buyCostGrowth ?? LINEAR_DEFAULTS.buyCostGrowth),
    buyIncomeDelta: String(raw.buyIncomeDelta ?? LINEAR_DEFAULTS.buyIncomeDelta),
  } as unknown as typeof LINEAR_DEFAULTS;
  const parameters = (Object.keys(LINEAR_DEFAULTS) as (keyof typeof LINEAR_DEFAULTS)[]).map((key) => ({
    key: format === "json-pointer" ? `/${key}` : key,
    type: LINEAR_PARAM_META[key].type,
    role: LINEAR_PARAM_META[key].role,
    value: resolved[key],
  }));
  const extra = Object.fromEntries(Object.entries(raw).filter(([key]) => !Object.hasOwn(LINEAR_DEFAULTS, key)));
  return { resolved, parameters: [...parameters, ...flattenParams(extra, format)] };
}

/** The first sentence of an error, without the remedy a simulation command would print. */
function errorReason(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.split(/\.(?:\s|$)/)[0]!.trim();
}

/**
 * Price the level table with the model the simulator runs. Income is priced at prestige multiplier 1: the
 * runtimes (`income_at`, `IncomeAt`) multiply by the live multiplier, as the `income` curve formula does.
 * A level the model rejects (a value past the float64 range) ends the table; the finite rows are kept.
 */
function linearLevels(args: {
  scenario: ScenarioV1;
  registry: ModelRegistry;
  levels: number;
}): { rows: EngineLevelRow[]; stopReason?: string } {
  const E = createNumberEngine();
  const rows: EngineLevelRow[] = [];
  let compiled;
  try {
    compiled = compileScenario<number, string, Record<string, unknown>>({
      E,
      // Only the model is needed for the level table; drop the strategy so no
      // strategy registry is required.
      scenario: { ...args.scenario, strategy: undefined },
      registry: args.registry,
      opts: { allowSuffixNotation: true },
    });
  } catch (error) {
    return { rows, stopReason: `the scenario does not compile (${errorReason(error)})` };
  }
  let totalCost = 0;
  for (let level = 0; level < args.levels; level += 1) {
    const state: SimState<number, string, Record<string, unknown>> = {
      ...compiled.initial,
      prestige: { ...compiled.initial.prestige, multiplier: 1 },
      vars: { ...compiled.initial.vars, owned: level },
    };
    let cost: number | undefined;
    let income: number;
    try {
      const action = compiled.model.actions(compiled.ctx, state).find((x) => x.id === "buy.generator");
      cost = action?.cost(compiled.ctx, state)?.amount;
      income = compiled.model.income(compiled.ctx, state).amount;
    } catch (error) {
      return { rows, stopReason: `the model rejects level ${level} (${errorReason(error)})` };
    }
    if (cost === undefined || !Number.isFinite(cost) || !Number.isFinite(income)) {
      return { rows, stopReason: `level ${level} exceeds the float64 range` };
    }
    rows.push({
      level,
      cost: formatEngineNumber(cost),
      totalCost: formatEngineNumber(totalCost),
      incomePerSec: formatEngineNumber(income),
    });
    totalCost += cost;
    if (!Number.isFinite(totalCost)) {
      return { rows, stopReason: `the total cost after level ${level} exceeds the float64 range` };
    }
  }
  return { rows };
}

/**
 * Build the engine-neutral intermediate document. It reads only the validated scenario and,
 * for the built-in `linear` model, prices levels with the same model code the simulator runs.
 */
export function buildEngineParams(args: {
  scenario: ScenarioV1;
  registry: ModelRegistry;
  scenarioHash: string;
  cliVersion: string;
  levels: number;
}): EngineParamsV1 {
  const { scenario } = args;
  const notes: string[] = [];
  const isLinear = scenario.model.id === "linear" && scenario.model.version === 1;
  const rawParams = scenario.model.params;
  const rootValue = rawParams !== undefined && !isRecord(rawParams);
  const parameterKeyFormat = rootValue || hasLiteralNames(asRecord(rawParams)) ? "json-pointer" : undefined;
  let parameters: EngineParameter[];
  let curves: EngineCurve[] = [];
  let levels: EngineParamsV1["levels"];

  if (isLinear) {
    const linear = linearParameters(rawParams, parameterKeyFormat);
    parameters = linear.parameters;
    const p = linear.resolved;
    curves = [
      {
        id: "buy.generator.cost",
        kind: "geometric",
        variable: "owned",
        base: p.buyCostBase,
        growth: p.buyCostGrowth,
        formula: `cost(n) = ${p.buyCostBase} * ${p.buyCostGrowth}^n`,
      },
      {
        id: "income",
        kind: "linear",
        variable: "owned",
        base: p.incomePerSec,
        perUnit: p.buyIncomeDelta,
        formula: `incomePerSec(n) = (${p.incomePerSec} + ${p.buyIncomeDelta} * n) * prestigeMultiplier`,
      },
    ];
    if (args.levels > 0) {
      const { rows, stopReason } = linearLevels({ scenario, registry: args.registry, levels: args.levels });
      if (rows.length < args.levels) {
        notes.push(`Level table stops at ${rows.length} of ${args.levels} rows: ${stopReason ?? "later values exceed the float64 range"}.`);
      }
      levels = { variable: "owned", actionId: "buy.generator", rows };
    }
  } else {
    parameters = flattenParams(rawParams, parameterKeyFormat);
    notes.push(
      `Model ${scenario.model.id}@${scenario.model.version} has no derived engine curves. Parameters are exported as declared; curves and level tables are not derived.`,
    );
  }

  // The empty JSON Pointer refers to the entire parameter value, including an array or scalar.
  if (rootValue) parameters = [encodeParameter("", rawParams)];
  const initial = scenario.initial;
  const vars = initial.vars === undefined ? {} : initial.vars;
  const walletBucket = initial.wallet.bucket === "0" ? undefined : initial.wallet.bucket;
  const extended = parameterKeyFormat !== undefined || walletBucket !== undefined || initial.maxMoneyEver !== undefined || !isRecord(vars);
  const sections = scenarioSections(scenario);
  return {
    format: extended ? ENGINE_PARAMS_EXTENDED_FORMAT : ENGINE_PARAMS_FORMAT,
    formatVersion: ENGINE_PARAMS_FORMAT_VERSION,
    source: {
      ...(scenario.meta?.id !== undefined ? { scenarioId: scenario.meta.id } : {}),
      ...(scenario.meta?.title !== undefined ? { title: scenario.meta.title } : {}),
      scenarioHash: args.scenarioHash,
      cliVersion: args.cliVersion,
    },
    unit: { code: scenario.unit.code, ...(scenario.unit.symbol !== undefined ? { symbol: scenario.unit.symbol } : {}) },
    model: { id: scenario.model.id, version: scenario.model.version },
    clock: {
      stepSec: scenario.clock.stepSec,
      ...(scenario.clock.durationSec !== undefined ? { durationSec: scenario.clock.durationSec } : {}),
      ...(scenario.clock.untilExpr !== undefined ? { untilExpr: scenario.clock.untilExpr } : {}),
    },
    policy: {
      mode: scenario.policy.mode,
      ...(scenario.policy.maxLogGap !== undefined ? { maxLogGap: scenario.policy.maxLogGap } : {}),
    },
    ...(scenario.strategy
      ? {
          strategy: {
            id: scenario.strategy.id,
            ...(scenario.strategy.params !== undefined ? { params: scenario.strategy.params } : {}),
          },
        }
      : {}),
    initial: {
      t: initial.t ?? 0,
      wallet: initial.wallet.amount,
      ...(walletBucket !== undefined ? { walletBucket } : {}),
      ...(initial.maxMoneyEver !== undefined ? { maxMoneyEver: initial.maxMoneyEver } : {}),
      vars: structuredClone(vars),
      prestige: {
        count: initial.prestige?.count ?? 0,
        points: initial.prestige?.points ?? "0",
        multiplier: initial.prestige?.multiplier ?? "1",
      },
    },
    ...(parameterKeyFormat ? { parameterKeyFormat } : {}),
    parameters,
    curves,
    ...(levels ? { levels } : {}),
    ...(sections ? { scenarioSections: sections } : {}),
    notes,
  };
}

export function isEngineParamsDocument(input: unknown): input is EngineParamsV1 {
  const x = asRecord(input);
  return x.format === ENGINE_PARAMS_FORMAT || x.format === ENGINE_PARAMS_EXTENDED_FORMAT;
}

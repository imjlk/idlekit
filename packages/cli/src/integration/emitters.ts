import { createNumberEngine, parseMoney } from "@idlekit/core";
import { decodeEngineParameter, type EngineParameter, type EngineParamsV1 } from "./engineParams";

export const ENGINE_TARGETS = ["generic", "godot", "unity", "ts"] as const;
export type EngineTarget = (typeof ENGINE_TARGETS)[number];
export const ENGINE_FILE_FORMATS = ["json", "tres", "csv", "ts"] as const;
export type EngineFileFormat = (typeof ENGINE_FILE_FORMATS)[number];
export const CSV_TABLES = ["auto", "levels", "parameters"] as const;
export type CsvTable = (typeof CSV_TABLES)[number];

export const DEFAULT_GODOT_SCRIPT_PATH = "res://addons/idlekit/idlekit_economy.gd";

const SUPPORTED: Readonly<Record<EngineTarget, readonly EngineFileFormat[]>> = {
  generic: ["json"],
  godot: ["tres", "json"],
  unity: ["json", "csv"],
  ts: ["ts"],
};

export function defaultFileFormat(target: EngineTarget): EngineFileFormat {
  return SUPPORTED[target][0]!;
}

export function supportedFileFormats(target: EngineTarget): readonly EngineFileFormat[] {
  return SUPPORTED[target];
}

const FLOAT_ENGINE = createNumberEngine();
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/**
 * A finite float64 view of an amount, or `undefined` when the value does not fit or is not an amount.
 * Strings are read the way the scenario compiler reads them: decimal, scientific, or a two-letter alpha
 * suffix such as `1.5aa`. Hexadecimal, `Infinity`, and locale separators are not amounts.
 */
function toFloat(value: string | number | boolean): number | undefined {
  if (typeof value === "boolean") return undefined;
  let n: number;
  if (typeof value === "number") n = value;
  else if (DECIMAL.test(value.trim())) n = Number(value);
  else {
    try {
      n = parseMoney(FLOAT_ENGINE, value, { unit: { code: "_" }, suffix: { kind: "alphaInfinite", minLen: 2 } }).amount;
    } catch {
      return undefined;
    }
  }
  return Number.isFinite(n) ? n : undefined;
}

// ---------------------------------------------------------------- Godot

function godotString(value: string): string {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\n", "\\n")}"`;
}

/** Godot reads `1.0` as float and `1` as int. Typed float properties always get a decimal point. */
function godotFloat(value: number): string {
  if (Number.isNaN(value)) return "nan";
  if (!Number.isFinite(value)) return value > 0 ? "inf" : "-inf";
  const text = String(value);
  // Godot parses literals without "." or exponent as int64, so integral values always get a decimal point.
  return /[.eE]/.test(text) ? text : `${text}.0`;
}

function godotValue(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return Number.isSafeInteger(value) ? String(value) : godotFloat(value);
  if (typeof value === "string") return godotString(value);
  if (Array.isArray(value)) return `[${value.map((x) => godotValue(x)).join(", ")}]`;
  const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return "{}";
  return `{\n${entries.map(([k, v]) => `${godotString(k)}: ${godotValue(v)}`).join(",\n")}\n}`;
}

/** Amount parameters become floats when they fit, so GDScript reads them without parsing. */
function parameterValue(param: EngineParameter): unknown {
  if (param.encoding === "json") return decodeEngineParameter(param);
  if (param.type === "amount") return toFloat(param.value) ?? String(param.value);
  if (param.type === "number") return toFloat(param.value) ?? param.value;
  return param.value;
}

function parametersDictionary(doc: EngineParamsV1): Record<string, unknown> {
  return Object.fromEntries(doc.parameters.map(param => [param.key, parameterValue(param)]));
}

function packedFloats(values: readonly number[]): string {
  return `PackedFloat64Array(${values.map((x) => godotFloat(x)).join(", ")})`;
}

/**
 * Godot 4 text resource (`format=3`). The script at `scriptPath` declares the exported
 * properties; `examples/engine-integration/godot/addons/idlekit/idlekit_economy.gd` is the reference script.
 */
export function emitGodotTres(doc: EngineParamsV1, scriptPath = DEFAULT_GODOT_SCRIPT_PATH): string {
  const rows = doc.levels?.rows ?? [];
  const lines = [
    `[gd_resource type="Resource" script_class="IdlekitEconomy" load_steps=2 format=3]`,
    "",
    `[ext_resource type="Script" path=${godotString(scriptPath)} id="1_idlekit"]`,
    "",
    "[resource]",
    `script = ExtResource("1_idlekit")`,
    `format_version = ${doc.formatVersion}`,
    `scenario_id = ${godotString(doc.source.scenarioId ?? "")}`,
    `title = ${godotString(doc.source.title ?? "")}`,
    `scenario_hash = ${godotString(doc.source.scenarioHash)}`,
    `unit_code = ${godotString(doc.unit.code)}`,
    `unit_symbol = ${godotString(doc.unit.symbol ?? "")}`,
    `model_id = ${godotString(doc.model.id)}`,
    `model_version = ${doc.model.version}`,
    `step_sec = ${godotFloat(doc.clock.stepSec)}`,
    `duration_sec = ${godotFloat(doc.clock.durationSec ?? 0)}`,
    `initial_wallet = ${godotFloat(toFloat(doc.initial.wallet) ?? 0)}`,
    ...(doc.initial.walletBucket !== undefined ? [`initial_wallet_bucket_text = ${godotString(doc.initial.walletBucket)}`] : []),
    ...(doc.initial.maxMoneyEver !== undefined ? [`initial_max_money_ever_text = ${godotString(doc.initial.maxMoneyEver)}`] : []),
    `initial_vars = ${godotValue(doc.initial.vars)}`,
    `prestige_multiplier = ${godotFloat(toFloat(doc.initial.prestige.multiplier) ?? 1)}`,
    ...(doc.parameterKeyFormat ? [`parameter_key_format = ${godotString(doc.parameterKeyFormat)}`] : []),
    `parameters = ${godotValue(parametersDictionary(doc))}`,
    `curves = ${godotValue(doc.curves.map((curve) => ({ ...curve })))}`,
    `level_variable = ${godotString(doc.levels?.variable ?? "")}`,
    `cost_table = ${packedFloats(rows.map((row) => Number(row.cost)))}`,
    `income_table = ${packedFloats(rows.map((row) => Number(row.incomePerSec)))}`,
    "",
  ];
  return lines.join("\n");
}

/** Plain JSON for `JSON.parse_string` in GDScript: snake_case keys, floats where they fit. */
export function emitGodotJson(doc: EngineParamsV1): string {
  const rows = doc.levels?.rows ?? [];
  const body = {
    format_version: doc.formatVersion,
    scenario_id: doc.source.scenarioId ?? "",
    title: doc.source.title ?? "",
    scenario_hash: doc.source.scenarioHash,
    unit_code: doc.unit.code,
    unit_symbol: doc.unit.symbol ?? "",
    model_id: doc.model.id,
    model_version: doc.model.version,
    step_sec: doc.clock.stepSec,
    duration_sec: doc.clock.durationSec ?? 0,
    initial_wallet: toFloat(doc.initial.wallet) ?? 0,
    ...(doc.initial.walletBucket !== undefined ? { initial_wallet_bucket_text: doc.initial.walletBucket } : {}),
    ...(doc.initial.maxMoneyEver !== undefined ? { initial_max_money_ever_text: doc.initial.maxMoneyEver } : {}),
    initial_vars: doc.initial.vars,
    prestige_multiplier: toFloat(doc.initial.prestige.multiplier) ?? 1,
    ...(doc.parameterKeyFormat ? { parameter_key_format: doc.parameterKeyFormat } : {}),
    parameters: parametersDictionary(doc),
    curves: doc.curves,
    level_variable: doc.levels?.variable ?? "",
    cost_table: rows.map((row) => Number(row.cost)),
    income_table: rows.map((row) => Number(row.incomePerSec)),
  };
  return `${JSON.stringify(body, null, 2)}\n`;
}

// ---------------------------------------------------------------- Unity

/**
 * JSON shaped for `JsonUtility.FromJsonOverwrite`: no dictionaries, every field present,
 * one type per field. Each amount carries a float (`value`) and the exact text (`text`).
 */
export function emitUnityJson(doc: EngineParamsV1): string {
  const body = {
    formatVersion: doc.formatVersion,
    scenarioId: doc.source.scenarioId ?? "",
    title: doc.source.title ?? "",
    scenarioHash: doc.source.scenarioHash,
    unitCode: doc.unit.code,
    unitSymbol: doc.unit.symbol ?? "",
    modelId: doc.model.id,
    modelVersion: doc.model.version,
    stepSec: doc.clock.stepSec,
    durationSec: doc.clock.durationSec ?? 0,
    initialWallet: toFloat(doc.initial.wallet) ?? 0,
    initialWalletText: doc.initial.wallet,
    ...(doc.initial.walletBucket !== undefined ? { initialWalletBucketText: doc.initial.walletBucket } : {}),
    ...(doc.initial.maxMoneyEver !== undefined ? { initialMaxMoneyEverText: doc.initial.maxMoneyEver } : {}),
    // JsonUtility cannot read a free-form object, so the initial vars always travel as JSON text.
    initialVarsJson: JSON.stringify(doc.initial.vars),
    prestigeMultiplier: toFloat(doc.initial.prestige.multiplier) ?? 1,
    ...(doc.parameterKeyFormat ? { parameterKeyFormat: doc.parameterKeyFormat } : {}),
    parameters: doc.parameters.map((param) => ({
      key: param.key,
      type: param.type,
      role: param.role ?? "other",
      ...(param.encoding ? { encoding: param.encoding } : {}),
      text: String(param.value),
      // String parameters (identifiers, JSON payloads) have no numeric value.
      value: param.type === "string" ? 0 : toFloat(param.value) ?? (param.value === true ? 1 : 0),
    })),
    curves: doc.curves.map((curve) => ({
      id: curve.id,
      kind: curve.kind,
      variable: curve.variable,
      baseText: curve.base,
      base: toFloat(curve.base) ?? 0,
      growth: curve.growth ?? 1,
      perUnitText: curve.perUnit ?? "0",
      perUnit: toFloat(curve.perUnit ?? "0") ?? 0,
      formula: curve.formula,
    })),
    levelVariable: doc.levels?.variable ?? "",
    levels: (doc.levels?.rows ?? []).map((row) => ({
      level: row.level,
      cost: Number(row.cost),
      costText: row.cost,
      totalCost: Number(row.totalCost),
      incomePerSec: Number(row.incomePerSec),
    })),
  };
  return `${JSON.stringify(body, null, 2)}\n`;
}

function csvCell(value: unknown): string {
  const raw = value === undefined || value === null ? "" : String(value);
  return /[",\n\r]/.test(raw) ? `"${raw.replaceAll('"', '""')}"` : raw;
}

function csvRows(rows: readonly (readonly unknown[])[]): string {
  return `${rows.map((row) => row.map((cell) => csvCell(cell)).join(",")).join("\n")}\n`;
}

/** One CSV table for a Unity importer: the level table when there is one, else the parameter table. */
export function emitUnityCsv(doc: EngineParamsV1, table: CsvTable = "auto"): string {
  const useLevels = table === "levels" || (table === "auto" && (doc.levels?.rows.length ?? 0) > 0);
  if (useLevels) {
    if (!doc.levels) throw new Error(`Model ${doc.model.id}@${doc.model.version} has no level table to export.`);
    return csvRows([
      ["level", "cost", "totalCost", "incomePerSec"],
      ...doc.levels.rows.map((row) => [row.level, row.cost, row.totalCost, row.incomePerSec]),
    ]);
  }
  const hasEncoding = doc.parameters.some(param => param.encoding !== undefined);
  return csvRows([
    ["key", "type", "role", "value", ...(hasEncoding ? ["encoding"] : []), ...(doc.parameterKeyFormat ? ["parameterKeyFormat"] : [])],
    ...doc.parameters.map((param) => [
      param.key, param.type, param.role ?? "other", param.value,
      ...(hasEncoding ? [param.encoding ?? ""] : []),
      ...(doc.parameterKeyFormat ? [doc.parameterKeyFormat] : []),
    ]),
  ]);
}


// ---------------------------------------------------------------- TypeScript

export const DEFAULT_TS_CONST_NAME = "IDLEKIT_ENGINE_PARAMS";
const TS_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

// Binding identifiers in a strict ECMAScript module exclude keywords, eval and arguments.
const RESERVED_BINDINGS = new Set((
  "arguments await break case catch class const continue debugger default delete do else enum eval export extends false " +
  "finally for function if implements import in instanceof interface let new null package private protected public return " +
  "static super switch this throw true try typeof var void while with yield"
).split(" "));

export function assertValidTsIdentifier(name: string): string {
  if (!TS_IDENTIFIER.test(name) || RESERVED_BINDINGS.has(name)) {
    throw new Error(`Invalid TypeScript identifier "${name}". Expected a non-reserved module binding.`);
  }
  return name;
}

function tsLiteral(value: unknown): string {
  const literal = JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item === "number" && !Number.isFinite(item)) throw new Error("TypeScript exports require finite numbers.");
    return item;
  }, 2);
  if (literal === undefined) throw new Error("TypeScript exports require JSON data.");
  // A computed key preserves JSON's own property semantics in object literals.
  return literal.replace(/^( *)"__proto__":/gm, '$1["__proto__"]:');
}

/**
 * Self-contained TypeScript module (`as const`) exporting the EngineParamsV1 document
 * and optional custom design tables JSON for type-safe runtime consumption.
 */
export function emitTypeScriptModule(
  doc: EngineParamsV1,
  options?: Readonly<{ constName?: string; tables?: unknown }>,
): string {
  const constName = assertValidTsIdentifier(options?.constName ?? DEFAULT_TS_CONST_NAME);
  const lines = [
    "// Generated by idlekit export engine --target ts",
    `// Source scenario: ${doc.source.scenarioId ?? "(unnamed)"} (${doc.model.id}@${doc.model.version})`.replace(/[\r\n\u2028\u2029]+/g, " "),
    "",
    `export const ${constName} = ${tsLiteral(doc)} as const;`,
    "",
    `export type ${constName}Type = typeof ${constName};`,
  ];
  if (options?.tables !== undefined) {
    lines.push(
      "",
      `export const ${constName}_TABLES = ${tsLiteral(options.tables)}${options.tables === null ? "" : " as const"};`,
      "",
      `export type ${constName}TablesType = typeof ${constName}_TABLES;`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

export function emitEngineFile(args: {
  doc: EngineParamsV1;
  target: EngineTarget;
  fileFormat: EngineFileFormat;
  csvTable?: CsvTable;
  godotScriptPath?: string;
  tsConstName?: string;
  tables?: unknown;
}): string {
  const { doc, target, fileFormat } = args;
  if (!SUPPORTED[target].includes(fileFormat)) {
    throw new Error(`Target ${target} does not support ${fileFormat}. Use one of: ${SUPPORTED[target].join(", ")}.`);
  }
  if (target === "generic") return `${JSON.stringify(doc, null, 2)}\n`;
  if (target === "godot") return fileFormat === "tres" ? emitGodotTres(doc, args.godotScriptPath) : emitGodotJson(doc);
  if (target === "ts") return emitTypeScriptModule(doc, { constName: args.tsConstName, tables: args.tables });
  return fileFormat === "csv" ? emitUnityCsv(doc, args.csvTable) : emitUnityJson(doc);
}

import { describe, expect, it } from "bun:test";
import { compileScenario, createModelRegistry, createNumberEngine, type ScenarioV1 } from "@idlekit/core";
import { createLinearFactory } from "../plugin/linearModel";
import { emitEngineFile, emitGodotJson, emitGodotTres, emitTypeScriptModule, emitUnityJson, emitUnityCsv, supportedFileFormats } from "./emitters";
import { buildEngineParams, decodeEngineParameter, ENGINE_PARAMS_FORMAT, formatEngineNumber, isEngineParamsDocument, type EngineParamsV1 } from "./engineParams";
import { verifyRuntime, withinTolerance } from "./runtimeVerify";
import { loadRegistries } from "../plugin/load";
import {
  DEFAULT_SUFFIXES,
  fitGeometric,
  fitLinear,
  importMappingSchema,
  importScenarioFromEngineParams,
  importScenarioWithMapping,
  parseCsv,
  parseQuantity,
} from "./scenarioImport";

function doc(overrides: Partial<EngineParamsV1> = {}): EngineParamsV1 {
  return {
    format: ENGINE_PARAMS_FORMAT,
    formatVersion: 1,
    source: { scenarioId: 'quote"d', title: "line\nbreak", scenarioHash: "0".repeat(64), cliVersion: "0.0.0" },
    unit: { code: "COIN" },
    model: { id: "plugin.generators", version: 2 },
    clock: { stepSec: 1 },
    policy: { mode: "drop" },
    initial: { t: 0, wallet: "5", vars: { producers: 1, nested: { a: 1 } }, prestige: { count: 0, points: "0", multiplier: "1" } },
    parameters: [
      { key: "baseIncome", type: "amount", value: "2" },
      { key: "upgrade.growth", type: "number", value: 1.5 },
      { key: "enabled", type: "boolean", value: true },
    ],
    curves: [],
    notes: [],
    ...overrides,
  } as EngineParamsV1;
}

describe("engine params helpers", () => {
  it("formats numbers compactly and recognises documents", () => {
    expect(formatEngineNumber(13.320000000000002)).toBe("13.32");
    expect(formatEngineNumber(1e21)).toBe("1e+21");
    expect(formatEngineNumber(0)).toBe("0");
    expect(isEngineParamsDocument(doc())).toBe(true);
    expect(isEngineParamsDocument({ format: "other" })).toBe(false);
  });

  it("escapes Godot strings and writes empty tables for models without levels", () => {
    const tres = emitGodotTres(doc());
    expect(tres).toContain('scenario_id = "quote\\"d"');
    expect(tres).toContain('title = "line\\nbreak"');
    expect(tres).toContain("cost_table = PackedFloat64Array()");
    expect(tres).toContain('"upgrade.growth": 1.5');
    expect(tres).toContain('"enabled": true');
    expect(tres).toContain("duration_sec = 0.0");
  });

  it("writes integral amounts beyond int64 as Godot float literals", () => {
    const tres = emitGodotTres(doc({ parameters: [{ key: "buyCostBase", type: "amount", value: "100000000000000000000" }] }));
    expect(tres).toContain('"buyCostBase": 100000000000000000000.0');
  });

  it("keeps a clock untilExpr through the engine-params import", () => {
    const imported = importScenarioFromEngineParams(doc({ clock: { stepSec: 1, untilExpr: "t >= 10" } }));
    expect(imported.scenario.clock).toEqual({ stepSec: 1, untilExpr: "t >= 10" });
  });

  it("falls back to the parameter CSV when there is no level table", () => {
    expect(emitUnityCsv(doc())).toBe("key,type,role,value\nbaseIncome,amount,other,2\nupgrade.growth,number,other,1.5\nenabled,boolean,other,true\n");
    expect(() => emitUnityCsv(doc(), "levels")).toThrow("no level table");
    expect(supportedFileFormats("godot")).toEqual(["tres", "json"]);
  });

  it("restores dotted plugin parameters on import", () => {
    const { scenario } = importScenarioFromEngineParams(doc(), { id: "renamed" });
    expect(scenario.meta?.id).toBe("renamed");
    expect(scenario.model).toEqual({
      id: "plugin.generators",
      version: 2,
      params: { baseIncome: "2", upgrade: { growth: 1.5 }, enabled: true },
    } as ScenarioV1["model"]);
    expect(scenario.initial.wallet.amount).toBe("5");
  });

  it("preserves literal dots, empty names and pointer escapes in all engine targets", () => {
    const scenario = importScenarioFromEngineParams(doc()).scenario;
    const params = {
      prices: { "tier.one": 3, tier: { one: 5 } },
      "": { "": null }, "a/b~1": { "dots.here": [1, 2] }, "root.key": "[1,2]",
    };
    const exported = buildEngineParams({
      scenario: { ...scenario, model: { ...scenario.model, params } }, registry: createModelRegistry([]),
      scenarioHash: "0".repeat(64), cliVersion: "test", levels: 0,
    });
    expect(importScenarioFromEngineParams(exported).scenario.model.params).toEqual(params);
    expect(exported.format).toBe("idlekit.engine-params.extended");
    expect(exported.parameterKeyFormat).toBe("json-pointer");
    expect(exported.parameters.map(param => param.key)).toEqual([
      "//", "/a~1b~01/dots.here", "/prices/tier/one", "/prices/tier.one", "/root.key",
    ]);
    const godot = JSON.parse(emitGodotJson(exported));
    expect(godot.parameter_key_format).toBe("json-pointer");
    expect(godot.parameters["/prices/tier/one"]).toBe(5);
    expect(godot.parameters["/prices/tier.one"]).toBe(3);
    expect(emitGodotTres(exported)).toContain('parameter_key_format = "json-pointer"');
    const unity = JSON.parse(emitUnityJson(exported));
    expect(unity.parameterKeyFormat).toBe("json-pointer");
    expect(unity.parameters.map((p: { key: string }) => p.key)).toEqual(exported.parameters.map(p => p.key));
    expect(emitUnityCsv(exported)).toContain("/prices/tier.one,integer,other,3,,json-pointer");
  });

  it("reads slash and tilde literally in an unmarked v1 document", () => {
    const parameters = [{ key: "/tiers~1.new", type: "integer", value: 7 }] as const;
    expect(importScenarioFromEngineParams(doc({ parameters })).scenario.model.params).toEqual({ "/tiers~1": { new: 7 } });
  });

  it("preserves nonzero wallet buckets, peak balances and plugin root values", () => {
    const source = importScenarioFromEngineParams(doc()).scenario;
    for (const value of [[1, { price: "2" }], 0, false, "coins", null]) {
      const initial = { ...source.initial, wallet: { ...source.initial.wallet, bucket: "0.125" }, maxMoneyEver: "9e400", vars: value };
      const scenario = { ...source, initial, model: { ...source.model, params: value } };
      const exported = buildEngineParams({ scenario, registry: createModelRegistry([]), scenarioHash: "0".repeat(64), cliVersion: "test", levels: 0 });
      const restored = importScenarioFromEngineParams(exported).scenario;
      expect(restored.initial).toEqual(initial);
      expect(restored.model.params).toEqual(value);
      expect(exported.format).toBe("idlekit.engine-params.extended");
      expect(exported.parameters.map(p => p.key)).toEqual([""]);
      const godot = JSON.parse(emitGodotJson(exported));
      expect(godot.initial_vars).toEqual(value);
      expect(godot.initial_wallet_bucket_text).toBe("0.125");
      expect(godot.initial_max_money_ever_text).toBe("9e400");
      const unity = JSON.parse(emitUnityJson(exported));
      expect(JSON.parse(unity.initialVarsJson)).toEqual(value);
      expect(unity.initialWalletBucketText).toBe("0.125");
      expect(unity.initialMaxMoneyEverText).toBe("9e400");
    }
  });

  it("rejects an unrecognized engine document version before importing", () => {
    const future = { ...doc(), formatVersion: 99 } as unknown as EngineParamsV1;
    expect(() => importScenarioFromEngineParams(future)).toThrow("Unsupported engine parameter format version");
  });

  it("marks each initial-state extension even when every parameter has a simple name", () => {
    const source = importScenarioFromEngineParams(doc()).scenario;
    const exportInitial = (initial: ScenarioV1["initial"]) => buildEngineParams({
      scenario: { ...source, initial }, registry: createModelRegistry([]),
      scenarioHash: "0".repeat(64), cliVersion: "test", levels: 0,
    });
    expect(exportInitial(source.initial).format).toBe(ENGINE_PARAMS_FORMAT);
    for (const initial of [
      { ...source.initial, wallet: { ...source.initial.wallet, bucket: "0.25" } },
      { ...source.initial, maxMoneyEver: "15" },
      { ...source.initial, vars: [1, 2] },
    ]) {
      const exported = exportInitial(initial);
      expect(exported.format).toBe("idlekit.engine-params.extended");
      expect(importScenarioFromEngineParams(exported).scenario.initial).toEqual(initial);
    }
  });

  it("uses the v1 JSON value encoding for a nested object with literal property names", () => {
    const scenario = importScenarioFromEngineParams(doc()).scenario;
    const prices = { "tier.one": 3, tier: { one: 5 }, "": null };
    const params = { shop: { prices }, rewards: { daily: 2 } };
    const exported = buildEngineParams({
      scenario: { ...scenario, model: { ...scenario.model, params } }, registry: createModelRegistry([]),
      scenarioHash: "0".repeat(64), cliVersion: "test", levels: 0,
    });
    expect(exported.parameterKeyFormat).toBeUndefined();
    expect(exported.parameters).toEqual([
      { key: "rewards.daily", type: "integer", value: 2 },
      { key: "shop.prices", type: "string", encoding: "json", value: JSON.stringify(prices) },
    ]);
    expect(importScenarioFromEngineParams(exported).scenario.model.params).toEqual(params);
    expect(JSON.parse(emitGodotJson(exported)).parameters["shop.prices"]).toEqual(prices);
  });

  it("rejects duplicate paths and collisions between branches and explicit values in either order", () => {
    const parent = { key: "prices", type: "string", encoding: "json", value: "{}" } as const;
    const child = { key: "prices.tier", type: "integer", value: 3 } as const;
    for (const parameters of [[parent, child], [child, parent], [child, child]]) {
      expect(() => importScenarioFromEngineParams(doc({ parameters }))).toThrow("Conflicting engine parameter path");
    }
    const root = { ...parent, key: "" };
    const nested = { ...child, key: "/prices" };
    for (const parameters of [[root, nested], [nested, root], [root, root]]) {
      expect(() => importScenarioFromEngineParams(doc({ parameterKeyFormat: "json-pointer", parameters })))
        .toThrow("the root must be the only JSON Pointer");
    }
  });

  it("rejects malformed pointer keys and unsupported key formats", () => {
    for (const key of ["amount", "/bad~", "/bad~2"]) {
      const parameters = [{ key, type: "integer", value: 1 }] as const;
      expect(() => importScenarioFromEngineParams(doc({ parameterKeyFormat: "json-pointer", parameters })))
        .toThrow("Invalid JSON Pointer");
    }
    const unknown = { ...doc(), parameterKeyFormat: "unknown" } as unknown as EngineParamsV1;
    expect(() => importScenarioFromEngineParams(unknown)).toThrow("Unsupported parameter key format");
  });
  it("round-trips structured values without interpreting JSON-looking strings", () => {
    const scenario = importScenarioFromEngineParams(doc()).scenario;
    const params = { recipes: [{ timeSec: 1, nested: { enabled: true } }], empty: {}, nil: null, nested: { empty: {}, values: ["1", 2, false, null] }, label: '[{"timeSec":1}]', objectText: '{"enabled":true}', nullText: "null" };
    const exported = buildEngineParams({ scenario: { ...scenario, model: { ...scenario.model, params } }, registry: createModelRegistry([]), scenarioHash: "0".repeat(64), cliVersion: "test", levels: 0 });
    expect(importScenarioFromEngineParams(exported).scenario.model.params).toEqual(params);
    expect(exported.parameters.find(p => p.key === "recipes")?.encoding).toBe("json");
    expect(exported.parameters.find(p => p.key === "label")?.encoding).toBeUndefined();
    const godot = JSON.parse(emitGodotJson(exported));
    expect(godot.parameters.recipes).toEqual(params.recipes);
    expect(godot.parameters.label).toBe(params.label);
    expect(emitGodotTres(exported)).toContain('"recipes": [{');
    const unity = JSON.parse(emitUnityJson(exported));
    expect(unity.parameters.find((p: { key: string }) => p.key === "recipes").encoding).toBe("json");
    expect(emitUnityCsv(exported).split("\n")[0]).toBe("key,type,role,value,encoding");
    // Legacy string payloads are intentionally not guessed or parsed.
    expect(decodeEngineParameter({ key: "x", type: "string", value: "[1]" })).toBe("[1]");
    expect(() => decodeEngineParameter({ key: "x", type: "string", encoding: "json", value: "not json" })).toThrow("Invalid JSON payload");
    expect(() => decodeEngineParameter({ key: "x", type: "string", encoding: "json", value: '"text"' })).toThrow("array, object or null");
  });

});

describe("table parsing", () => {
  it("parses RFC 4180 CSV with BOM, quotes, and blank lines", () => {
    const rows = parseCsv('\ufeffname,price,note\r\n"Big, shop","1,200","say ""hi"""\r\n\r\nsmall,3,"two\nlines"\n');
    expect(rows).toEqual([
      { name: "Big, shop", price: "1,200", note: 'say "hi"' },
      { name: "small", price: "3", note: "two\nlines" },
    ]);
  });

  it("reads separators, suffixes, and exact decimals", () => {
    expect(parseQuantity("1,500", DEFAULT_SUFFIXES, "x")).toEqual({ exact: "1500", value: 1500 });
    expect(parseQuantity("2.5K", DEFAULT_SUFFIXES, "x").value).toBe(2500);
    expect(parseQuantity("3m", DEFAULT_SUFFIXES, "x").value).toBe(3e6);
    expect(parseQuantity("1e400", DEFAULT_SUFFIXES, "x").exact).toBe("1e400");
    expect(parseQuantity(7, DEFAULT_SUFFIXES, "x")).toEqual({ value: 7 });
    expect(() => parseQuantity("4Qa", DEFAULT_SUFFIXES, "x")).toThrow("unknown unit suffix 'Qa'");
    expect(parseQuantity("4Qa", { ...DEFAULT_SUFFIXES, Qa: 1e15 }, "x").value).toBe(4e15);
    expect(() => parseQuantity("abc", DEFAULT_SUFFIXES, "x")).toThrow("is not a number");
  });
});

describe("curve fits", () => {
  it("recovers an exact geometric curve", () => {
    const levels = [0, 1, 2, 3, 4];
    const fit = fitGeometric(levels, levels.map((n) => 10 * 1.2 ** n));
    expect(Number(fit.base)).toBeCloseTo(10, 9);
    expect(fit.growth).toBeCloseTo(1.2, 9);
    expect(fit.r2).toBeCloseTo(1, 9);
    expect(fit.maxRelError).toBeLessThan(1e-9);
  });

  it("recovers an exact line", () => {
    const fit = fitLinear([0, 2, 4], [1, 2, 3]);
    expect(fit.base).toBe("1");
    expect(fit.perUnit).toBe("0.5");
    expect(fit.maxRelError).toBe(0);
  });

  it("warns when a cost table is not geometric", () => {
    const mapping = importMappingSchema.parse({
      format: "idlekit.import-mapping",
      formatVersion: 1,
      scenario: { id: "steps", unit: { code: "COIN" }, clock: { stepSec: 1 } },
      curves: { level: "lv", cost: "cost" },
    });
    const table = [
      { lv: 0, cost: 10 },
      { lv: 1, cost: 10 },
      { lv: 2, cost: 40 },
      { lv: 3, cost: 40 },
    ];
    const { report } = importScenarioWithMapping(table, mapping);
    expect(report.warnings.some((w) => w.includes("deviates"))).toBe(true);
  });
});

describe("runtime tolerance", () => {
  it("accepts either an absolute or a relative match", () => {
    expect(withinTolerance(1, 1, { relative: 0, absolute: 0 }).ok).toBe(true);
    expect(withinTolerance(100, 100.5, { relative: 0.01, absolute: 0 }).ok).toBe(true);
    expect(withinTolerance(13.32, 14, { relative: 1e-9, absolute: 1 }).ok).toBe(true);
    expect(withinTolerance(13.32, 14, { relative: 1e-9, absolute: 0 }).ok).toBe(false);
    expect(withinTolerance(0, 0, { relative: 0, absolute: 0 }).rel).toBe(0);
  });
});

describe("engine integration fidelity", () => {
  const registry = createModelRegistry([createLinearFactory()]);
  const linearScenario = (overrides: Partial<ScenarioV1> = {}): ScenarioV1 => ({
    schemaVersion: 1,
    meta: { id: "fidelity" },
    unit: { code: "COIN" },
    policy: { mode: "drop" },
    model: { id: "linear", version: 1, params: { incomePerSec: "1.5", buyCostBase: "10", buyCostGrowth: 1.15, buyIncomeDelta: "0.75" } },
    initial: { wallet: { unit: "COIN", amount: "5" }, vars: { owned: 0 }, prestige: { multiplier: "2.5" } },
    clock: { stepSec: 1, durationSec: 100 },
    ...overrides,
  });
  const exportLinear = (scenario: ScenarioV1, levels = 6) =>
    buildEngineParams({ scenario, registry, scenarioHash: "0".repeat(64), cliVersion: "test", levels });

  it("keeps an absent strategy absent on import", () => {
    const restored = importScenarioFromEngineParams(doc()).scenario;
    expect("strategy" in restored).toBe(false);
    expect(importScenarioFromEngineParams(doc({ strategy: { id: "greedy" } })).scenario.strategy).toEqual({ id: "greedy" });
  });

  it("applies the prestige multiplier once: runtime formulas match the core model at any multiplier", () => {
    const scenario = linearScenario();
    const exported = exportLinear(scenario);
    const E = createNumberEngine();
    const compiled = compileScenario<number, string, Record<string, unknown>>({ E, scenario, registry, opts: { allowSuffixNotation: true } });
    const godot = JSON.parse(emitGodotJson(exported));
    const unity = JSON.parse(emitUnityJson(exported));
    const incomeCurve = exported.curves.find(c => c.id === "income")!;
    expect(exported.levels!.rows).toHaveLength(6);
    for (const multiplier of [1, 2.5, 7]) {
      for (let level = 0; level < exported.levels!.rows.length; level += 1) {
        const state = { ...compiled.initial, prestige: { ...compiled.initial.prestige, multiplier }, vars: { owned: level } };
        const expected = compiled.model.income(compiled.ctx, state).amount;
        // idlekit_economy.gd income_at(level, multiplier) and IdlekitEconomy.IncomeAt(owned, multiplier).
        expect(godot.income_table[level] * multiplier).toBeCloseTo(expected, 9);
        expect(unity.levels[level].incomePerSec * multiplier).toBeCloseTo(expected, 9);
        // Past the table both runtimes fall back to the income curve with the same formula.
        expect((Number(incomeCurve.base) + Number(incomeCurve.perUnit) * level) * multiplier).toBeCloseTo(expected, 9);
        const cost = compiled.model.actions(compiled.ctx, state).find(a => a.id === "buy.generator")!.cost(compiled.ctx, state)!.amount;
        expect(godot.cost_table[level]).toBeCloseTo(cost, 9);
      }
    }
    expect(godot.prestige_multiplier).toBe(2.5);
  });

  it("reads suffix notation amounts through the money parser", () => {
    const suffixed = doc({ initial: { t: 0, wallet: "1.5aa", vars: {}, prestige: { count: 0, points: "0", multiplier: "2ab" } } });
    const godot = JSON.parse(emitGodotJson(suffixed));
    expect(godot.initial_wallet).toBe(1500);
    expect(godot.prestige_multiplier).toBe(2e6);
    expect(emitGodotTres(suffixed)).toContain("initial_wallet = 1500.0");
    const unity = JSON.parse(emitUnityJson(suffixed));
    expect(unity.initialWallet).toBe(1500);
    expect(unity.initialWalletText).toBe("1.5aa");
    expect(unity.prestigeMultiplier).toBe(2e6);
    const curves = doc({ curves: [{ id: "income", kind: "linear", variable: "owned", base: "1aa", perUnit: "2aa", formula: "" }] });
    expect(JSON.parse(emitUnityJson(curves)).curves[0]).toMatchObject({ base: 1000, perUnit: 2000 });
  });

  it("does not read hexadecimal or Infinity strings as numbers", () => {
    const parameters = [{ key: "hex", type: "string", value: "0x10" }, { key: "inf", type: "string", value: "Infinity" }] as const;
    const unity = JSON.parse(emitUnityJson(doc({ parameters })));
    expect(unity.parameters.map((p: { value: number }) => p.value)).toEqual([0, 0]);
  });

  it("keeps the finite level rows and notes why the table stops when the model rejects a level", () => {
    const growth = exportLinear(linearScenario({ model: { id: "linear", version: 1, params: { buyCostBase: "10", buyCostGrowth: 1e200 } } }), 5);
    expect(growth.levels!.rows.map(r => r.cost)).toEqual(["10", "1e+201"]);
    expect(growth.notes.join("\n")).toContain("Level table stops at 2 of 5 rows");
    const income = exportLinear(linearScenario({ model: { id: "linear", version: 1, params: { incomePerSec: "1e400" } } }), 5);
    expect(income.levels!.rows).toEqual([]);
    expect(income.notes.join("\n")).toContain("Level table stops at 0 of 5 rows");
    expect(income.curves.map(c => c.id)).toEqual(["buy.generator.cost", "income"]);
  });

  it("round-trips the scenario sections engines do not read", () => {
    const source: ScenarioV1 = {
      ...importScenarioFromEngineParams(doc({ strategy: { id: "greedy" } })).scenario,
      meta: { id: "full", title: "Full", description: "desc", tags: ["x", "y"] },
      engine: { name: "breakInfinity" },
      design: { intent: "scale-fantasy", sessionPattern: { id: "twice-daily", days: 3 } },
      constraints: { maxActionsPerStep: 1, minPrestigeIntervalSec: 60 },
      analysis: { eta: { mode: "analytic" }, growth: { windowSec: 30 } },
      monetization: { retention: { d1: 0.4 } },
      sim: { fast: true, eventLog: { enabled: false }, offline: { maxSec: 3600 } } as ScenarioV1["sim"],
      outputs: { format: "md", report: { includeTrace: true } },
    };
    const build = (scenario: ScenarioV1) =>
      buildEngineParams({ scenario, registry: createModelRegistry([]), scenarioHash: "0".repeat(64), cliVersion: "test", levels: 0 });
    const exported = build(source);
    expect(exported.format).toBe(ENGINE_PARAMS_FORMAT);
    const restored = importScenarioFromEngineParams(JSON.parse(JSON.stringify(exported))).scenario;
    for (const key of ["engine", "design", "constraints", "analysis", "monetization", "sim", "outputs"] as const) {
      expect(restored[key]).toEqual(source[key] as never);
    }
    expect(restored.meta).toEqual({ id: "full", title: "Full", description: "desc", tags: ["x", "y", "imported"] });
    // A second round trip does not stack the import tag.
    expect(importScenarioFromEngineParams(build(restored)).scenario.meta?.tags).toEqual(["x", "y", "imported"]);
  });

  it("treats empty, blank, hexadecimal and Infinity runtime strings as unavailable, not as numbers", async () => {
    const { modelRegistry, strategyRegistry } = await loadRegistries([]);
    const scenario = linearScenario({ strategy: { id: "greedy" } });
    const verify = (value: string | number) => verifyRuntime({
      scenario, modelRegistry, strategyRegistry, seed: 1, tolerance: { relative: 1e-9, absolute: 1e-9 },
      traceEvery: 10, durationSec: 20, maxRows: 1,
      adapter: { id: "probe", incomePerSec: () => 0, actionCosts: () => ({ "buy.generator": value }) },
    }).metrics.find(m => m.metric === "cost:buy.generator")!;
    for (const value of ["", "  ", "0x1", "Infinity", "1e400", "1,000"]) {
      const metric = verify(value);
      expect({ value, compared: metric.compared, skipped: metric.skipped > 0 }).toEqual({ value, compared: 0, skipped: true });
    }
    expect(verify("10").compared).toBeGreaterThan(0);
    expect(verify(" 1e1 ").compared).toBeGreaterThan(0);
  });

  it("writes Unity initialVarsJson for every format", () => {
    expect(JSON.parse(JSON.parse(emitUnityJson(doc())).initialVarsJson)).toEqual({ producers: 1, nested: { a: 1 } });
  });

  it("validates module bindings and preserves table values", () => {
    for (const name of ["class", "await", "arguments", "eval", "enum", "interface"]) {
      expect(() => emitTypeScriptModule(doc(), { constName: name })).toThrow("Invalid TypeScript identifier");
    }
    expect(() => emitTypeScriptModule(doc(), { tables: { cap: Number.POSITIVE_INFINITY } })).toThrow("finite numbers");
    expect(emitTypeScriptModule(doc(), { tables: null })).toContain("_TABLES = null;");
    const value = Object.fromEntries([["__proto__", 42]]);
    expect(emitTypeScriptModule(doc(), { tables: value })).toContain('["__proto__"]: 42');
    const source = { ...doc().source, scenarioId: "season\u2028one\u2029two" };
    expect(emitTypeScriptModule({ ...doc(), source }).split("\n")[1]).toContain("season one two");
  });

  it("emits a strict TypeScript module with byte-equal tables for --target ts", async () => {
    expect(supportedFileFormats("ts")).toEqual(["ts"]);
    const tables = {
      tiers: [{ id: "common", mult: 1 }, { id: "mythic", mult: 8.5 }],
      bossTimerSec: 30,
    };
    const tsCode = emitEngineFile({
      doc: doc(),
      target: "ts",
      fileFormat: "ts",
      tsConstName: "STARFALL_PARAMS",
      tables,
    });
    expect(tsCode).toContain("export const STARFALL_PARAMS =");
    expect(tsCode).toContain("export type STARFALL_PARAMSType = typeof STARFALL_PARAMS;");
    expect(tsCode).toContain("export const STARFALL_PARAMS_TABLES =");
    expect(tsCode).toContain("export type STARFALL_PARAMSTablesType = typeof STARFALL_PARAMS_TABLES;");

    // Verify strict TypeScript compilation (noEmit) and byte-equal JSON payload preservation.
    const { mkdtemp, rm, writeFile } = await import("fs/promises");
    const { tmpdir } = await import("os");
    const { join, resolve } = await import("path");
    const dir = await mkdtemp(join(tmpdir(), "idlekit-ts-export-"));
    try {
      const filePath = join(dir, "starfall.ts");
      const tsconfigPath = join(dir, "tsconfig.json");
      await writeFile(filePath, tsCode);
      await writeFile(
        tsconfigPath,
        JSON.stringify({
          compilerOptions: { strict: true, noEmit: true, target: "ES2022", module: "ESNext" },
          files: ["starfall.ts"],
        }),
      );
      const tscBin = resolve(import.meta.dir, "../../../../node_modules/.bin/tsc");
      const check = Bun.spawnSync([tscBin, "-p", tsconfigPath, "--noEmit"], {
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(check.exitCode).toBe(0);

      const tablesMatch = tsCode.match(/export const STARFALL_PARAMS_TABLES = ([\s\S]*?) as const;/);
      expect(tablesMatch).not.toBeNull();
      expect(JSON.parse(tablesMatch![1]!)).toEqual(tables);
      expect(JSON.stringify(JSON.parse(tablesMatch![1]!))).toBe(JSON.stringify(tables));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }

    expect(() => emitTypeScriptModule(doc(), { constName: "123-bad" })).toThrow("Invalid TypeScript identifier");
  });
});

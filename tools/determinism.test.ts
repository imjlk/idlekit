import { describe, expect, it } from "bun:test";
import { readFileSync } from "fs";
import { resolve } from "path";

const root = resolve(import.meta.dir, "..");
// Transpiling drops comments and types, so the scan sees only code that runs.
const transpiler = new Bun.Transpiler({ loader: "ts" });
const AMBIENT_SOURCES = /\b(?:Math\.random|Date\.now|performance\.now)\b/g;
const DYNAMIC_CODE = /\bnew\s+Function\s*\(|(?<![\w$.])Function\s*\(|(?<![\w$.])eval\s*\(/g;

/**
 * Injectable wall-clock defaults that only bound how long work may run. The simulated economy
 * never reads them.
 */
const CLOCK_ALLOWLIST: Readonly<Record<string, string>> = {
  "packages/core/src/sim/executionBackend.ts":
    "default `clock` for `budget.taskTimeoutMs`: it can mark a slow trial `incomplete`, never change a finished trial",
  "packages/core/src/sim/analysis/parameterSearch.ts":
    "default `now` for the optional `timeLimitMs` stop: without a limit the result does not depend on it",
};
/** The checked `until` expression path compiles a validated expression. */
const DYNAMIC_CODE_ALLOWLIST: Readonly<Record<string, string>> = {
  "packages/core/src/scenario/compile.ts": "unsafeCompileUntilExpr for scenario `until` expressions",
};

function scan(dirs: readonly string[], pattern: RegExp): Record<string, string[]> {
  const hits: Record<string, string[]> = {};
  for (const dir of dirs) {
    for (const rel of new Bun.Glob("**/*.{ts,tsx}").scanSync({ cwd: resolve(root, dir) })) {
      if (rel.includes(".test.") || rel.includes(".probe.")) continue;
      const path = `${dir}/${rel.replaceAll("\\", "/")}`;
      const code = transpiler.transformSync(readFileSync(resolve(root, path), "utf8").replace(/^#!.*/, ""));
      const found = [...code.matchAll(pattern)].map((match) => match[0].replace(/\s+/g, " "));
      if (found.length > 0) hits[path] = [...new Set(found)].sort();
    }
  }
  return hits;
}

describe("simulation determinism guard", () => {
  it("reads no ambient randomness or clock in money and core, except allowlisted budget clocks", () => {
    const hits = scan(["packages/money/src", "packages/core/src"], AMBIENT_SOURCES);
    expect(Object.keys(hits).filter((path) => !(path in CLOCK_ALLOWLIST))).toEqual([]);
    // An allowlisted file may only read the clock, and a stale entry must go.
    for (const path of Object.keys(CLOCK_ALLOWLIST)) expect({ path, hits: hits[path] }).toEqual({ path, hits: ["performance.now"] });
  });

  it("compiles code from strings only in the allowlisted file", () => {
    const hits = scan(["packages/money/src", "packages/core/src", "packages/cli/src"], DYNAMIC_CODE);
    expect(Object.keys(hits).sort()).toEqual(Object.keys(DYNAMIC_CODE_ALLOWLIST).sort());
  });

  it("ignores comments and finds calls that span lines", () => {
    const code = transpiler.transformSync("// Math.random()\n/** Date.now() */\nconst f = new\n  Function('return 1');\nconst g = globalThis.performance.now();\n");
    expect([...code.matchAll(AMBIENT_SOURCES)].map((match) => match[0])).toEqual(["performance.now"]);
    expect([...code.matchAll(DYNAMIC_CODE)]).toHaveLength(1);
    expect([..."obj.eval(x); myFunction(1)".matchAll(DYNAMIC_CODE)]).toHaveLength(0);
  });
});

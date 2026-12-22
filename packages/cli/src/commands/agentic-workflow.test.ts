import { describe, expect, it } from "bun:test";
import { readFile, writeFile } from "fs/promises";
import { join, resolve } from "path";
import { createTempDir, removePath, REPO_ROOT, runCli } from "../testkit/bun";

const FORGE_SCENARIO = resolve(REPO_ROOT, "examples/tutorials/01-cafe-baseline.json");

describe("agentic workflow contracts", () => {
  it("emits a structured JSON error envelope on stderr when --json or --error-format json fails", async () => {
    const dir = await createTempDir("idlekit-json-err");
    try {
      const badScenario = join(dir, "bad.json");
      await writeFile(badScenario, JSON.stringify({ schemaVersion: 1 }));

      const invalid = runCli(["simulate", badScenario, "--format", "json", "--error-format", "json"], { check: false });
      expect(invalid.exitCode).toBe(1);
      const parsed = JSON.parse(invalid.stderr.trim());
      expect(parsed.ok).toBe(false);
      expect(parsed.error.code).toBe("SCENARIO_INVALID");
      expect(typeof parsed.error.message).toBe("string");

      const usage = runCli(["validate", "--json"], { check: false });
      expect(usage.exitCode).toBe(1);
      const parsedUsage = JSON.parse(usage.stderr.trim());
      expect(parsedUsage.ok).toBe(false);
      expect(parsedUsage.error.code).toBe("CLI_USAGE");
    } finally {
      await removePath(dir);
    }
  }, 30_000);

  it("binds live method=metric checks in idk evaluate without manual observations", async () => {
    const dir = await createTempDir("idlekit-live-checks");
    try {
      const makeChecks = (threshold: number) =>
        JSON.stringify({
          schemaVersion: 1,
          contract: "idlekit.balance-checks.v1",
          failOn: ["error"],
          advisory: null,
          checks: [
            {
              id: "end-net-worth-positive",
              metricId: "simulate.endNetWorth",
              definition: "live-sim",
              method: "metric",
              scenarioVersion: null,
              specVersion: null,
              engineId: null,
              pluginVersion: null,
              seed: null,
              unit: "currency",
              algorithmVersion: null,
              operator: "gte",
              threshold,
              upperThreshold: null,
              severity: "error",
              missingPolicy: "fail",
            },
          ],
          observations: [],
        });

      const passPath = join(dir, "checks-pass.json");
      const failPath = join(dir, "checks-fail.json");
      await writeFile(passPath, makeChecks(1));
      await writeFile(failPath, makeChecks(1e30));

      const passRun = runCli(["evaluate", FORGE_SCENARIO, "--checks", passPath, "--horizons", "30m,2h", "--format", "json"], {
        check: false,
      });
      expect(passRun.exitCode).toBe(0);
      const passJson = JSON.parse(passRun.stdout);
      expect(passJson.ok).toBe(true);
      expect(passJson.balanceChecks.pass).toBe(true);
      expect(passJson.balanceChecks.results[0].verdict).toBe("pass");
      expect(passJson.balanceChecks.results[0].evidence.value).toBeGreaterThan(1);

      const failRun = runCli(["evaluate", FORGE_SCENARIO, "--checks", failPath, "--horizons", "30m,2h", "--format", "json"], {
        check: false,
      });
      expect(failRun.exitCode).toBe(2);
      const failJson = JSON.parse(failRun.stdout);
      expect(failJson.ok).toBe(false);
      expect(failJson.balanceChecks.exitCode).toBe(2);
    } finally {
      await removePath(dir);
    }
  }, 180_000);

  it("runs closed-loop optimize -> --out-scenario -> --checks -> --export-ts in a single command", async () => {
    const dir = await createTempDir("idlekit-opt-loop");
    try {
      const studyPath = join(dir, "study.json");
      const checksPath = join(dir, "checks.json");
      const tablesPath = join(dir, "tables.json");
      const outScenario = join(dir, "best-scenario.json");
      const outTs = join(dir, "best-economy.ts");

      await writeFile(
        studyPath,
        JSON.stringify({
          schemaVersion: 1,
          parameters: [{ path: "model.params.buyCostGrowth", min: 1.08, max: 1.15 }],
          objectives: [{ kind: "endNetWorthLog10", weight: 1 }],
          evaluation: { sessionPattern: "short-bursts", days: 1, draws: 1 },
        }),
      );
      await writeFile(
        checksPath,
        JSON.stringify({
          schemaVersion: 1,
          contract: "idlekit.balance-checks.v1",
          failOn: ["error"],
          advisory: null,
          checks: [
            {
              id: "worth-positive",
              metricId: "simulate.endNetWorth",
              definition: "live",
              method: "metric",
              scenarioVersion: null,
              specVersion: null,
              engineId: null,
              pluginVersion: null,
              seed: null,
              unit: "currency",
              algorithmVersion: null,
              operator: "gt",
              threshold: 0,
              upperThreshold: null,
              severity: "error",
              missingPolicy: "fail",
            },
          ],
          observations: [],
        }),
      );
      await writeFile(tablesPath, JSON.stringify({ tiers: [{ id: "t1", mult: 1.5 }] }));

      const res = runCli(
        [
          "optimize",
          FORGE_SCENARIO,
          "--spec",
          studyPath,
          "--method",
          "grid",
          "--max-runs",
          "3",
          "--seed",
          "7",
          "--out-scenario",
          outScenario,
          "--checks",
          checksPath,
          "--export-ts",
          outTs,
          "--tables",
          tablesPath,
          "--ts-name",
          "BEST_CAFE_ECONOMY",
          "--format",
          "json",
        ],
        { check: false },
      );
      expect(res.exitCode).toBe(0);
      const report = JSON.parse(res.stdout);
      expect(report.artifacts.scenarioPath).toBe(outScenario);
      expect(report.artifacts.tsExportPath).toBe(outTs);
      expect(report.balanceChecks.pass).toBe(true);

      const patchedJson = JSON.parse(await readFile(outScenario, "utf8"));
      expect(patchedJson.schemaVersion).toBe(1);
      const tsCode = await readFile(outTs, "utf8");
      expect(tsCode).toContain("export const BEST_CAFE_ECONOMY");
      expect(tsCode).toContain("as const");

      const tsconfigPath = join(dir, "tsconfig.json");
      await writeFile(
        tsconfigPath,
        JSON.stringify({
          compilerOptions: { strict: true, noEmit: true, target: "ES2022", module: "ESNext" },
          files: ["best-economy.ts"],
        }),
      );
      const tc = Bun.spawnSync([resolve(REPO_ROOT, "node_modules/.bin/tsc"), "-p", tsconfigPath, "--noEmit"], {
        cwd: REPO_ROOT,
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(tc.exitCode).toBe(0);
    } finally {
      await removePath(dir);
    }
  }, 90_000);
});

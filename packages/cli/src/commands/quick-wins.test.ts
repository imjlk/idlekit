import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { resolve } from "path";
import { createTempDir, readText, removePath, runCli, runCliFailure, runCliJson, writeText } from "../testkit/bun";

const BASELINE = "../../examples/tutorials/01-cafe-baseline.json";

describe("CLI output quick wins", () => {
  let dir = "";
  beforeAll(async () => {
    dir = await createTempDir("idk-quick-wins-");
  });
  afterAll(async () => {
    await removePath(dir);
  });

  it("ltv --format md renders a report, not object placeholders", () => {
    const md = runCli(["ltv", BASELINE, "--horizons", "30m,2h", "--step", "60", "--format", "md"]).stdout;
    expect(md).not.toContain("[object Object]");
    expect(md).toStartWith("# LTV Report");
    expect(md).toContain("| Horizon | End net worth (");
    expect(md).toContain("LTV/user, net of CPI");
    expect(md).toMatch(/\| 30m \| /);
  });

  it("ltv --format csv flattens nested fields", () => {
    const csv = runCli(["ltv", BASELINE, "--horizons", "30m", "--step", "60", "--format", "csv"]).stdout;
    expect(csv).not.toContain("[object Object]");
  });

  it("simulate --format md renders a report", () => {
    const md = runCli(["simulate", BASELINE, "--duration", "60", "--format", "md"]).stdout;
    expect(md).toStartWith("# Simulate Report");
    expect(md).toContain("- End net worth: ");
    expect(md).not.toContain("[object Object]");
  });

  it("evaluate md labels LTV as net of CPI", () => {
    const md = runCli(["evaluate", BASELINE, "--days", "1", "--horizons", "10s", "--step", "60", "--format", "md"]).stdout;
    expect(md).toContain("Modeled LTV/user, net of CPI (model currency)");
  });

  it("validate checks every file argument", async () => {
    const bad = resolve(dir, "bad.json");
    await writeText(bad, JSON.stringify({ schemaVersion: 1 }));
    const both = runCli(["validate", BASELINE, BASELINE]).stdout;
    expect(both.match(/^OK: /gm)).toHaveLength(2);
    const failed = runCliFailure(["validate", BASELINE, bad]);
    expect(failed.stdout).toContain(`OK: ${BASELINE}`);
    expect(`${failed.stderr}${failed.stdout}`).toContain("SCENARIO_INVALID");
    expect(`${failed.stderr}${failed.stdout}`).toContain(bad);
  });

  it("doctor treats missing shell completions as a warning", async () => {
    const rc = resolve(dir, "empty.zshrc");
    await writeText(rc, "");
    const json = runCliJson(["doctor", "--format", "json", "--shell", "zsh", "--rc", rc]);
    const installed = json.checks.find((check: { id: string }) => check.id === "completions.installed");
    expect(installed).toMatchObject({ ok: false, severity: "warning" });
    expect(json.ok).toBeTrue();
    const md = runCli(["doctor", "--format", "md", "--shell", "zsh", "--rc", rc]).stdout;
    expect(md).toContain("- Overall: pass");
    expect(md).toContain("- completions.installed: warn (");
    expect(await readText(rc)).toBe("");
  });
});

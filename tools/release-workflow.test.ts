import { describe, expect, it } from "bun:test";
import { readFileSync } from "fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createRequire } from "module";
import { resolve } from "path";
import { RELEASE_PACKAGES } from "./release-packages";

const { parse } = createRequire(resolve(import.meta.dir, "../packages/cli/package.json"))("yaml") as {
  parse: (input: string) => unknown;
};

type Step = {
  name: string;
  uses?: string;
  run?: string;
  with?: Record<string, string>;
  env?: Record<string, string>;
};
type Job = { if: string; needs?: string; permissions: Record<string, string>; outputs?: Record<string, string>; steps: Step[] };
type Workflow = {
  on: { push: { branches: string[] }; workflow_dispatch: { inputs: { publish: { type: string; default: boolean } } } };
  permissions: Record<string, string>;
  jobs: { prepare: Job; plan: Job; publish: Job };
};
const workflow = parse(readFileSync(resolve(import.meta.dir, "../.github/workflows/release.yml"), "utf8")) as Workflow;
const PACKAGE_NAMES = RELEASE_PACKAGES.map((dir) => dir.slice("packages/".length));
const triggers = (file: string) =>
  (parse(readFileSync(resolve(import.meta.dir, "../.github/workflows", file), "utf8")) as { on: Record<string, unknown> }).on;

/** Evaluate only the boolean/string subset used by these job guards. */
function allows(guard: string, event: string, ref: string, publish: boolean): boolean {
  const expression = guard
    .replaceAll("github.event_name", JSON.stringify(event))
    .replaceAll("github.ref", JSON.stringify(ref))
    .replaceAll("inputs.publish", String(publish));
  if (!/^(?:\s|'[^'\\]*'|"[^"\\]*"|true|false|&&|\|\||!|==|\(|\))*$/.test(expression)) {
    throw new Error("Unsupported release guard syntax");
  }
  return Boolean(Function(`return (${expression})`)());
}

describe("release preparation and publishing", () => {
  it("commits and lists exactly the release packages in the prepare job", () => {
    const create = workflow.jobs.prepare.steps.find((step) => step.name === "Create or update release PR")!.run!;
    const releaseFiles = (paths: Iterable<string>) => [...paths].filter((path) => path.startsWith("packages/")).sort();
    const expected = releaseFiles(RELEASE_PACKAGES.flatMap((dir) => [`${dir}/package.json`, `${dir}/CHANGELOG.md`]));
    const allowed = create.match(/^\s*(\.sampo\/changesets\/\*\.md\|[^)]*)\) ;;$/m)?.[1]?.split("|");
    expect(releaseFiles(allowed ?? [])).toEqual(expected);
    const added = create.match(/^\s*git add -- (.*)$/m)?.[1]?.split(/\s+/);
    expect(releaseFiles(added ?? [])).toEqual(expected);
    const listed = create.match(/for \(const pkg of (\[[^\]]*\])\)/)?.[1];
    expect(JSON.parse(listed ?? "null")).toEqual(PACKAGE_NAMES);
  });

  it("names every public workspace once, after the workspaces it depends on", async () => {
    const published: string[] = [];
    for (const path of new Bun.Glob("packages/*/package.json").scanSync({ cwd: resolve(import.meta.dir, "..") })) {
      const manifest = await Bun.file(resolve(import.meta.dir, "..", path)).json();
      if (manifest.private !== true && manifest.publishConfig?.access === "public") published.push(path.replace(/\/package\.json$/, ""));
    }
    expect(published.sort()).toEqual([...RELEASE_PACKAGES].sort());
    const names: string[] = [];
    for (const dir of RELEASE_PACKAGES) {
      const manifest = await Bun.file(resolve(import.meta.dir, "..", dir, "package.json")).json();
      const internal = Object.keys(manifest.dependencies ?? {}).filter((name) => name.startsWith("@idlekit/"));
      expect({ dir, unordered: internal.filter((name) => !names.includes(name)) }).toEqual({ dir, unordered: [] });
      names.push(manifest.name);
    }
  });

  for (const outcome of ["successful", "failed"] as const) {
    it(`selects npm and restores the exact publish lockfile after a ${outcome} publisher`, async () => {
      const steps = workflow.jobs.publish.steps;
      const selection = steps.findIndex((step) => step.name === "Select npm for trusted publishing");
      const publish = steps.findIndex((step) => step.with?.command === "publish");
      const restoration = steps.findIndex((step) => step.name === "Restore publish lockfile");
      expect(selection).toBeGreaterThan(steps.findIndex((step) => step.name === "Recheck selected commit before publishing"));
      expect(selection).toBeLessThan(publish);
      expect(restoration).toBeGreaterThan(publish);
      expect((steps[restoration] as Step & { if?: string })?.if).toBe("always()");
      const prefix = resolve(tmpdir(), "idlekit-publish-wiring-");
      const fixture = await mkdtemp(prefix);
      const runnerTemp = resolve(fixture, "runner-temp");
      const original = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('{"packages":{"pinned":"1.0.0"}}\n')]);
      const lockPath = resolve(fixture, "bun.lock");
      const bash = process.platform === "win32" ? resolve(process.env.ProgramFiles ?? "C:/Program Files", "Git/bin/bash.exe") : "bash";
      const execute = (script: string) => Bun.spawnSync([bash, "--noprofile", "--norc", "-e", "-c", script], {
        cwd: fixture, env: { ...process.env, RUNNER_TEMP: runnerTemp.replaceAll("\\", "/") }, stdout: "pipe", stderr: "pipe",
      });
      try {
        await mkdir(runnerTemp);
        await Bun.write(lockPath, original);
        const selected = execute(steps[selection]!.run!);
        expect(selected.exitCode).toBe(0);
        expect(await Bun.file(lockPath).exists()).toBeFalse();
        expect(new Uint8Array(await Bun.file(resolve(runnerTemp, "idlekit-publish.bun.lock")).arrayBuffer())).toEqual(original);
        try {
          const publisher = execute(outcome === "failed" ? "exit 17" : "true");
          expect(publisher.exitCode).toBe(outcome === "failed" ? 17 : 0);
          if (outcome === "failed") await Bun.write(lockPath, "partial publisher lockfile");
        } finally {
          expect(execute(steps[restoration]!.run!).exitCode).toBe(0);
        }
        expect(new Uint8Array(await Bun.file(lockPath).arrayBuffer())).toEqual(original);
        expect(await Bun.file(resolve(runnerTemp, "idlekit-publish.bun.lock")).exists()).toBeFalse();
      } finally {
        if (!resolve(fixture).startsWith(prefix)) throw new Error("Unexpected publish fixture path");
        await rm(fixture, { recursive: true, force: true });
      }
    });
  }

  it("holds publish manifests across the whole publisher run and always releases them", () => {
    const steps = workflow.jobs.publish.steps;
    const hold = steps.findIndex((step) => step.name === "Hold publish manifests");
    const publish = steps.findIndex((step) => step.with?.command === "publish");
    const release = steps.findIndex((step) => step.name === "Release publish manifests");
    expect(hold).toBeGreaterThan(steps.findIndex((step) => step.name === "Release preflight"));
    expect(hold).toBeLessThan(publish);
    expect(release).toBeGreaterThan(publish);
    expect(steps[hold]?.run).toBe("bun tools/package-manifest.ts hold");
    expect(steps[release]?.run).toBe("bun tools/package-manifest.ts release");
    expect((steps[release] as Step & { if?: string })?.if).toBe("always()");
  });

  it("preserves dependencies while preparing workspace versions through the actual workflow steps", async () => {
    const steps = workflow.jobs.prepare.steps;
    const preservation = steps.findIndex((step) => step.name === "Preserve release dependency resolutions");
    const release = steps.findIndex((step) => step.with?.command === "release");
    const refresh = steps.findIndex((step) => step.name === "Refresh workspace lockfile");
    expect(preservation).toBeGreaterThan(steps.findIndex((step) => step.name === "Install"));
    expect(preservation).toBeLessThan(release);
    expect(refresh).toBeGreaterThan(release);
    const prefix = resolve(tmpdir(), "idlekit-release-wiring-");
    const fixture = await mkdtemp(prefix);
    try {
      await mkdir(resolve(fixture, "tools"));
      for (const file of ["release-lockfile.ts", "release-packages.ts"]) {
        await Bun.write(resolve(fixture, "tools", file), readFileSync(resolve(import.meta.dir, file)));
      }
      await Bun.write(resolve(fixture, "package.json"), JSON.stringify({ name: "fixture", private: true, workspaces: ["packages/*"] }));
      for (const pkg of PACKAGE_NAMES) {
        await mkdir(resolve(fixture, "packages", pkg), { recursive: true });
        await Bun.write(resolve(fixture, "packages", pkg, "package.json"), JSON.stringify({ name: `@idlekit/${pkg}`, version: "0.1.1" }));
      }
      const bash = process.platform === "win32" ? resolve(process.env.ProgramFiles ?? "C:/Program Files", "Git/bin/bash.exe") : "bash";
      const execute = (script: string) => {
        const result = Bun.spawnSync([bash, "--noprofile", "--norc", "-e", "-c", 'bun() { "$BUN_TEST_EXE" "$@"; }\n' + script], {
          cwd: fixture,
          env: { ...process.env, RUNNER_TEMP: fixture.replaceAll("\\", "/"), BUN_TEST_EXE: process.execPath.replaceAll("\\", "/") },
          stdout: "pipe", stderr: "pipe",
        });
        if (result.exitCode !== 0) throw new Error(result.stderr.toString() || `Release step exited ${result.exitCode}`);
      };
      await execute("bun install --lockfile-only --ignore-scripts");
      const before = new Uint8Array(await Bun.file(resolve(fixture, "bun.lock")).arrayBuffer());
      await execute(steps[preservation]!.run!);
      expect(await Bun.file(resolve(fixture, "bun.lock")).exists()).toBeFalse();
      expect(new Uint8Array(await Bun.file(resolve(fixture, "idlekit-release.bun.lock")).arrayBuffer())).toEqual(before);
      // Sampo's version/changelog phase is exercised with the pinned binaries in the release fixture.
      for (const pkg of PACKAGE_NAMES) {
        await Bun.write(resolve(fixture, "packages", pkg, "package.json"), JSON.stringify({ name: `@idlekit/${pkg}`, version: "0.2.0" }));
      }
      await execute(steps[refresh]!.run!);
      type FixtureLock = { packages: unknown; workspaces: Record<string, { version: string }> };
      const after = Bun.JSONC.parse(await Bun.file(resolve(fixture, "bun.lock")).text()) as FixtureLock;
      expect(after.packages).toEqual((Bun.JSONC.parse(new TextDecoder().decode(before)) as FixtureLock).packages);
      for (const pkg of PACKAGE_NAMES) expect(after.workspaces[`packages/${pkg}`]?.version).toBe("0.2.0");
    } finally {
      if (!resolve(fixture).startsWith(prefix)) throw new Error("Unexpected release fixture path");
      await rm(fixture, { recursive: true, force: true });
    }
  });

  it("plans publication on every main push and on a manual retry, and publishes only what the plan selects", () => {
    const cases = [
      ["push", "refs/heads/main", false, true, true],
      ["push", "refs/heads/main", true, true, true],
      ["workflow_dispatch", "refs/heads/main", false, true, false],
      ["workflow_dispatch", "refs/heads/main", true, false, true],
      ["workflow_dispatch", "refs/heads/feature", false, false, false],
      ["workflow_dispatch", "refs/heads/feature", true, false, false],
      ["pull_request", "refs/heads/main", true, false, false],
    ] as const;
    for (const [event, ref, publish, prepareAllowed, planAllowed] of cases) {
      expect(allows(workflow.jobs.prepare.if, event, ref, publish)).toBe(prepareAllowed);
      expect(allows(workflow.jobs.plan.if, event, ref, publish)).toBe(planAllowed);
    }
    expect(workflow.jobs.publish.needs).toBe("plan");
    expect(workflow.jobs.publish.if).toBe("needs.plan.outputs.publish == 'true'");
    const decide = workflow.jobs.plan.steps.find((step) => step.run === "bun tools/release-registry.ts plan");
    expect(workflow.jobs.plan.outputs?.publish).toBe(`\${{ steps.${(decide as Step & { id?: string })?.id}.outputs.publish }}`);
    expect(decide?.env).toEqual({ RELEASE_EVENT: "${{ github.event_name }}", SELECTED_SHA: "${{ github.sha }}" });
    expect(workflow.on.push.branches).toEqual(["main"]);
    expect(workflow.on.workflow_dispatch.inputs.publish).toMatchObject({ type: "boolean", default: false });
  });

  it("runs every required check on the release PR, which GITHUB_TOKEN pushes would not start", () => {
    expect(workflow.jobs.prepare.permissions.actions).toBe("write");
    const create = workflow.jobs.prepare.steps.find((step) => step.name === "Create or update release PR")!.run!;
    expect(create.indexOf("for workflow in ci.yml docs-verify.yml codeql.yml; do")).toBeGreaterThan(create.indexOf("git push"));
    expect(create).toContain('gh workflow run "$workflow" --ref release/main');
    expect(create).toContain("Merging this PR publishes");
    for (const file of ["ci.yml", "docs-verify.yml", "codeql.yml"]) expect(triggers(file)).toHaveProperty("workflow_dispatch");
  });

  it("verifies the registry after publishing, and only verifies on a manual retry with nothing to publish", () => {
    const steps = workflow.jobs.publish.steps;
    const verify = steps.findIndex((step) => step.name === "Verify published packages");
    expect(verify).toBeGreaterThan(steps.findIndex((step) => step.name === "Restore publish lockfile"));
    expect((steps[verify] as Step & { if?: string }).if).toBeUndefined();
    expect(steps[verify]?.run).toBe("bun tools/release-registry.ts verify");
    const retry = workflow.jobs.plan.steps.find((step) => step.name === "Verify published packages") as Step & { if?: string };
    expect(retry.run).toBe("bun tools/release-registry.ts verify");
    expect(retry.if).toBe("steps.plan.outputs.publish == 'false' && steps.plan.outputs.verify == 'true'");
  });

  it("keeps publish commands and registry credentials out of preparation", () => {
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(workflow.jobs.prepare.permissions["id-token"]).toBeUndefined();
    expect(workflow.jobs.plan.permissions).toEqual({ contents: "read" });
    expect(workflow.jobs.publish.permissions["id-token"]).toBe("write");
    expect(JSON.stringify(workflow.jobs.prepare)).not.toContain("setup-node@");
    expect(JSON.stringify(workflow.jobs.plan)).not.toContain("setup-node@");
    // npm publishes through Trusted Publishing only; the packages refuse token publishes.
    for (const job of Object.values(workflow.jobs)) {
      expect(JSON.stringify(job)).not.toContain("NPM_TOKEN");
      expect(JSON.stringify(job)).not.toContain("NODE_AUTH_TOKEN");
    }
    for (const [jobName, job] of Object.entries(workflow.jobs)) {
      const actions = job.steps.filter((step) => step.uses?.startsWith("bruits/sampo/"));
      const expected = { prepare: ["release"], plan: [], publish: ["publish"] }[jobName];
      expect(actions.map((action) => action.with?.command)).toEqual(expected!);
    }
  });

  it("reuses main CI only in the preflight step, which alone sees the actions-read token", () => {
    const publish = workflow.jobs.publish;
    expect(publish.permissions).toEqual({ actions: "read", contents: "write", "id-token": "write" });
    const steps = publish.steps;
    const preflight = steps.findIndex((step) => step.name === "Release preflight");
    expect(steps[preflight]?.run).toBe("bun run publish:gate --reuse-ci");
    expect(steps[preflight]?.env).toEqual({ CI_EVIDENCE_TOKEN: "${{ github.token }}" });
    expect(steps.filter((step) => JSON.stringify(step).includes("github.token"))).toEqual([steps[preflight]!]);
    const readme = steps.findIndex((step) => step.run === "bun run readme:smoke");
    expect(readme).toBeGreaterThan(preflight);
    expect(readme).toBeLessThan(steps.findIndex((step) => step.name === "Recheck selected commit before publishing"));
  });

  it("pins publication to the manual request and checks main on both sides of preflight", () => {
    const steps = workflow.jobs.publish.steps;
    expect(steps.find((step) => step.uses?.startsWith("actions/checkout@"))?.with?.ref).toBe("${{ github.sha }}");
    const checks = steps.filter((step) => step.env?.SELECTED_SHA === "${{ github.sha }}");
    expect(checks).toHaveLength(2);
    const preflight = steps.findIndex((step) => step.name === "Release preflight");
    expect(steps.indexOf(checks[0]!)).toBeLessThan(preflight);
    expect(steps.indexOf(checks[1]!)).toBeGreaterThan(preflight);
    for (const check of checks) {
      expect(check.run).toContain('git rev-parse HEAD');
      expect(check.run).toContain('git ls-remote origin refs/heads/main');
    }
    expect(checks[0]?.run).toContain('git checkout -B main "$SELECTED_SHA"');
  });
});

import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join, relative, resolve, sep } from "path";
import { RELEASE_PACKAGES } from "./release-packages";

const root = resolve(import.meta.dir, "..");
const toPosix = (path: string) => path.split(sep).join("/");

/** Shipping direction: a package may import only the packages listed for it. */
const ALLOWED_DEPENDENCIES: Readonly<Record<string, readonly string[]>> = {
  "@idlekit/money": [],
  "@idlekit/core": ["@idlekit/money"],
  "@idlekit/cli": ["@idlekit/core"],
};
const DEPENDENCY_SECTIONS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] as const;

const STATIC_SPECIFIER = /^[ \t]*(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']/gm;
const SIDE_EFFECT_SPECIFIER = /^[ \t]*import\s*["']([^"']+)["']/gm;
const DYNAMIC_SPECIFIER = /\bimport\(\s*["']([^"']+)["']\s*[,)]/g;
const transpiler = new Bun.Transpiler({ loader: "ts" });

/** Every module specifier, type-only ones included: a type import still ships in the declaration files. */
function specifiers(source: string): string[] {
  const found = new Set<string>();
  for (const pattern of [STATIC_SPECIFIER, SIDE_EFFECT_SPECIFIER, DYNAMIC_SPECIFIER]) {
    for (const match of source.matchAll(pattern)) found.add(match[1]!);
  }
  return [...found];
}

function resolveRelative(fromFile: string, specifier: string): string | null {
  const base = resolve(dirname(fromFile), specifier);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")]) {
    if (statSync(candidate, { throwIfNoEntry: false })?.isFile()) return candidate;
  }
  return null;
}

/** Modules reachable from a barrel through relative and `@idlekit/*` imports, mapped through `barrels`. */
function reachableModules(entry: string, barrels: Readonly<Record<string, string>> = {}): string[] {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const specifier of specifiers(readFileSync(file, "utf8"))) {
      const target = specifier.startsWith(".") ? resolveRelative(file, specifier) : barrels[specifier] ?? null;
      if (specifier.startsWith(".") && target === null) throw new Error(`${toPosix(relative(root, file))} imports unresolved ${specifier}`);
      if (target !== null) queue.push(target);
    }
  }
  return [...seen].map((file) => toPosix(relative(root, file))).sort();
}

const isTestkit = (path: string) => /(^|\/)src\/testkit\//.test(path);
const isShipped = (path: string) => !path.includes(".test.") && !isTestkit(path);

type Workspace = { dir: string; name: string; manifest: Record<string, unknown> };
const workspaces: Workspace[] = await Promise.all(
  RELEASE_PACKAGES.map(async (dir) => {
    const manifest = (await Bun.file(resolve(root, dir, "package.json")).json()) as Record<string, unknown>;
    return { dir, name: String(manifest.name), manifest };
  }),
);
const barrels = Object.fromEntries(
  workspaces.filter(({ manifest }) => manifest.exports).map(({ dir, name }) => [name, resolve(root, dir, "src/index.ts")]),
);
const ownerOf = (absolute: string) => workspaces.find(({ dir }) => toPosix(relative(root, absolute)).startsWith(`${dir}/`));

describe("testkit stays out of the published packages", () => {
  for (const name of ["@idlekit/money", "@idlekit/core"]) {
    it(`${name} exports nothing from src/testkit, directly or through another module`, () => {
      const reached = reachableModules(barrels[name]!, barrels);
      // A walk that stops at the barrel would pass vacuously.
      expect(reached.length).toBeGreaterThan(10);
      expect(reached.filter(isTestkit)).toEqual([]);
      expect(reached.filter((path) => path.includes(".test."))).toEqual([]);
    });
  }

  it("excludes src/testkit from each library build", async () => {
    for (const dir of ["packages/money", "packages/core"]) {
      const build = (await Bun.file(resolve(root, dir, "tsconfig.build.json")).json()) as { exclude?: string[] };
      expect({ dir, excluded: build.exclude?.includes("src/testkit/**/*.ts") }).toEqual({ dir, excluded: true });
    }
  });

  it("finds a testkit module behind a type-only re-export", () => {
    const fixture = mkdtempSync(join(tmpdir(), "idlekit-testkit-boundary-"));
    try {
      mkdirSync(join(fixture, "src/testkit"), { recursive: true });
      writeFileSync(join(fixture, "src/index.ts"), 'export * from "./engine";\n');
      writeFileSync(join(fixture, "src/engine.ts"), 'import type {\n  Case,\n} from "./testkit/cases";\nexport type Engine = Case;\n');
      writeFileSync(join(fixture, "src/testkit/cases.ts"), "export type Case = number;\n");
      const reached = reachableModules(join(fixture, "src/index.ts")).map((path) => path.slice(path.indexOf("src/")));
      expect(reached).toEqual(["src/engine.ts", "src/index.ts", "src/testkit/cases.ts"]);
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });
});

describe("package dependency direction cli -> core -> money", () => {
  it("declares only the allowed internal dependencies in every manifest section", () => {
    for (const { name, manifest } of workspaces) {
      const internal = DEPENDENCY_SECTIONS.flatMap((section) =>
        Object.keys((manifest[section] ?? {}) as Record<string, string>).filter((dep) => dep.startsWith("@idlekit/")),
      );
      expect({ name, internal: internal.sort() }).toEqual({ name, internal: [...(ALLOWED_DEPENDENCIES[name] ?? ["(unknown package)"])].sort() });
    }
  });

  it("imports other packages only in the allowed direction, and shipped code only through declared names", () => {
    const problems: string[] = [];
    for (const { dir, name, manifest } of workspaces) {
      const declared = Object.keys((manifest.dependencies ?? {}) as Record<string, string>);
      const allowed = new Set([...(ALLOWED_DEPENDENCIES[name] ?? []), name]);
      for (const rel of new Bun.Glob("src/**/*.{ts,tsx}").scanSync({ cwd: resolve(root, dir) })) {
        const file = resolve(root, dir, rel);
        const path = toPosix(relative(root, file));
        const source = readFileSync(file, "utf8");
        const found = specifiers(source);
        // The scanner keeps type-only imports; it must never miss one that Bun sees.
        for (const { path: seen } of transpiler.scanImports(source.replace(/^#!.*/, ""))) {
          if (!found.includes(seen)) problems.push(`${path}: scanner missed ${seen}`);
        }
        for (const specifier of found) {
          const bare = /^@idlekit\/[^/]+/.exec(specifier)?.[0];
          const target = bare ?? (specifier.startsWith(".") ? ownerOf(resolve(dirname(file), specifier))?.name : undefined);
          if (target === undefined || target === name) continue;
          // Tests may reach further down (a CLI test can use the core testkit), never up.
          const direction = isShipped(path) ? allowed : new Set([...allowed, ...transitive(name)]);
          if (!direction.has(target)) problems.push(`${path}: ${name} must not import ${target} (${specifier})`);
          if (isShipped(path) && !bare) problems.push(`${path}: shipped code reaches ${target} by relative path (${specifier})`);
          if (isShipped(path) && bare && !declared.includes(bare)) problems.push(`${path}: ${bare} is not in ${dir}/package.json dependencies`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});

function transitive(name: string): string[] {
  const out: string[] = [];
  const queue = [...(ALLOWED_DEPENDENCIES[name] ?? [])];
  while (queue.length > 0) {
    const next = queue.shift()!;
    if (out.includes(next)) continue;
    out.push(next);
    queue.push(...(ALLOWED_DEPENDENCIES[next] ?? []));
  }
  return out;
}

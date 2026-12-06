import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { RELEASE_PACKAGES } from "./release-packages";

const CHANGESETS = resolve(import.meta.dir, "../.sampo/changesets");
/** Sampo keys for the published packages, read from their manifests. */
const PACKAGE_KEYS = RELEASE_PACKAGES.map(
  (dir) => `npm/${(JSON.parse(readFileSync(resolve(import.meta.dir, "..", dir, "package.json"), "utf8")) as { name: string }).name}`,
);
// v1 policy: no `major`. Sampo also rejects a changelog tag such as `minor (Added)` unless
// .sampo/config.toml configures changesets.tags, so only the bare bump is accepted.
const BUMPS = new Set(["patch", "minor"]);

/** Problems with the pending changesets in `dir`; an empty list passes. */
function changesetProblems(dir: string): string[] {
  const problems: string[] = [];
  for (const entry of readdirSync(dir).sort()) {
    if (entry === ".gitkeep") continue;
    if (!entry.endsWith(".md") || !statSync(join(dir, entry)).isFile()) {
      problems.push(`${entry}: only *.md changesets and .gitkeep belong in .sampo/changesets`);
      continue;
    }
    const text = readFileSync(join(dir, entry), "utf8").replace(/\r\n/g, "\n");
    const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
    if (!match) {
      problems.push(`${entry}: missing --- front matter`);
      continue;
    }
    const seen = new Set<string>();
    for (const line of match[1]!.split("\n")) {
      const field = /^(\S+):\s*(.*?)\s*$/.exec(line);
      if (!field) {
        problems.push(`${entry}: unreadable front matter line ${JSON.stringify(line)}`);
        continue;
      }
      const [, key, bump] = field;
      if (!PACKAGE_KEYS.includes(key!)) problems.push(`${entry}: unknown package key ${key} (use ${PACKAGE_KEYS.join(", ")})`);
      if (seen.has(key!)) problems.push(`${entry}: ${key} is listed twice`);
      seen.add(key!);
      if (!BUMPS.has(bump!)) problems.push(`${entry}: ${key} bump ${JSON.stringify(bump)} is not patch or minor`);
    }
    if (seen.size === 0) problems.push(`${entry}: names no package`);
    if (match[2]!.trim() === "") problems.push(`${entry}: empty release note`);
  }
  return problems;
}

describe("pending Sampo changesets", () => {
  it("name only published packages with a patch or minor bump and a release note", () => {
    expect(PACKAGE_KEYS).toEqual(["npm/@idlekit/money", "npm/@idlekit/core", "npm/@idlekit/cli"]);
    expect(changesetProblems(CHANGESETS)).toEqual([]);
  });

  it("rejects a major bump, an unknown key, an empty note, and stray files", () => {
    const fixture = mkdtempSync(join(tmpdir(), "idlekit-changesets-"));
    try {
      const write = (name: string, text: string) => writeFileSync(join(fixture, name), text);
      write(".gitkeep", "");
      write("ok.md", "---\r\nnpm/@idlekit/core: minor\r\nnpm/@idlekit/cli: patch\r\n---\r\n\r\nAdds a flag.\r\n");
      write("major.md", "---\nnpm/@idlekit/core: major\n---\n\nBreaks it.\n");
      write("tagged.md", "---\nnpm/@idlekit/core: minor (Added)\n---\n\nTagged.\n");
      write("unknown.md", "---\nnpm/@idlekit/analysis: patch\n---\n\nNew package.\n");
      write("twice.md", "---\nnpm/@idlekit/cli: patch\nnpm/@idlekit/cli: minor\n---\n\nTwice.\n");
      write("empty.md", "---\nnpm/@idlekit/money: patch\n---\n\n  \n");
      write("bare.md", "Just a note.\n");
      write("README.txt", "Notes.\n");
      mkdirSync(join(fixture, "drafts"));
      expect(changesetProblems(fixture)).toEqual([
        "README.txt: only *.md changesets and .gitkeep belong in .sampo/changesets",
        "bare.md: missing --- front matter",
        "drafts: only *.md changesets and .gitkeep belong in .sampo/changesets",
        "empty.md: empty release note",
        'major.md: npm/@idlekit/core bump "major" is not patch or minor',
        'tagged.md: npm/@idlekit/core bump "minor (Added)" is not patch or minor',
        "twice.md: npm/@idlekit/cli is listed twice",
        "unknown.md: unknown package key npm/@idlekit/analysis (use npm/@idlekit/money, npm/@idlekit/core, npm/@idlekit/cli)",
      ]);
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });
});

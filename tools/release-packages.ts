/**
 * The workspaces published to npm, in dependency order: each one depends only on those before it.
 * Pack, preflight, manifest rewrite, lockfile and registry tools read this list. The prepare job in
 * .github/workflows/release.yml spells the same paths in shell; tools/release-workflow.test.ts checks
 * those lists against this one.
 */
export const RELEASE_PACKAGES = ["packages/money", "packages/core", "packages/cli"] as const;

export type ReleasePackage = (typeof RELEASE_PACKAGES)[number];

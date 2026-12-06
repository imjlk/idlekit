# Release Process (v1)

Korean version: [release-process_ko.md](./release-process_ko.md)

Roadmap: [roadmap.md](./roadmap.md)
Public repo operations: [public-repo-ops.md](./public-repo-ops.md)

Official support in v1: Bun `>=1.4.2` only. Node.js and browser runtimes are not part of the v1 compatibility contract.

## Principles

- Prefer additive v1 changes over breaking changes
- Update CLI help, docs, schemas, and tests together
- Manage changelogs, version bumps, and publishing through Sampo
- `bunli release` is not part of this repository's release contract
- Keep `major` bumps disabled during v1 unless a migration path is prepared
- Do not publish until design-decision gates pass: worth-aware growth, `experience`, session patterns, milestones, perceived progression, and Monte Carlo

The Bun minimum change has a prepared [Bun 1.4.2 and Gunshi migration guide](./bun-14-migration.md). The maintainer approved a `minor` bump for this migration. Review its changeset, migration guide, and release plan before the release PR is approved.

## GitHub automation model

The pinned Sampo action's `release` command only edits versions and changelogs;
the workflow creates the PR separately. Its `auto` command can fall through to
publishing, so neither job uses it. The preparation job has no npm credentials
or OIDC permission.

CI's `changesets` job runs that same pinned action (action 0.23.1, sampo-core 0.22.0)
as `release` with `dry-run: true` on every pull request and push. Sampo parses every
pending changeset before the dry-run stop, so a changeset that the prepare job would
reject, such as a `minor (Added)` bump without `changesets.tags` in `.sampo/config.toml`,
fails the PR check. The publish job installs the `sampo@0.26.0`
CLI, which is built on the same sampo-core 0.22.0, for the `release:plan` step of
`publish:gate`. Use that CLI version for a local `bun run release:plan` so both paths
validate changesets with the same rules. `tools/ci-workflow.test.ts` fails when the
CLI pin and the action's core drift apart.

Merging the release PR publishes. On every push to `main`, the `plan` job
(`bun tools/release-registry.ts plan`) publishes only when the pushed commit is still the
head of `main` and some package version is not on npm yet. Only a merged release PR changes
package versions, so pending changesets for later work do not hold those versions back: if
another PR lands before the release run publishes, the newer run publishes them. Any other
push skips publication with the reason in the log. An unpublished version older than the
package's npm `latest` fails the run, because npm would move `latest` backward. A manual
run with `publish=true` replans the current head of `main`, not the commit of a failed run,
and fails instead of skipping.
When npm already has every version, for example after a run whose uploads succeeded
but whose tags or GitHub releases failed, the retry only verifies the registry; create
any missing tag or GitHub release by hand.

The publish job does not repeat the checks that CI already ran on the same commit.
CI and Docs Verify start with Release on the push to `main`, so its preflight runs
`bun run publish:gate --reuse-ci`. That first runs the steps that build and check the
packages it publishes: `build`, `install:smoke`, `public:check`, `replay:verify`,
`kpi:report`, `kpi:regress`, and `release:plan`. Then it waits up to 30 minutes
(`CI_EVIDENCE_WAIT_SEC`) for the CI and Docs Verify runs of the selected commit. Only a
`push` run on `main` for that exact SHA, from `.github/workflows/ci.yml` or
`.github/workflows/docs-verify.yml` in this repository, counts; pull request,
manual, other-branch, and other-commit runs are ignored. Each run must conclude `success`
with the jobs that ran the reused steps (`checks`, `typecheck`, `test`, `docs-verify`)
successful. Those runs then stand in for `typecheck`, `runtime:check`, `generate:check`,
`doctor:completions`, `test`, `docs:verify`, and `templates:check`, each of which runs the
same command without a condition there; `tools/ci-evidence.test.ts` fails when that
mapping drifts. A failed or cancelled run, or any failed job in it, fails the publish
job. The gate never retries that check locally, so a red `main` does not publish. When
a run has not appeared five minutes into the wait, the deadline passes, the GitHub API
keeps failing, or a required job is missing, the gate runs those checks itself, as
`bun run publish:gate` without the flag always does. A run that cannot be reused still
waits for the other runs before that, so one of them that turns red fails the job. A newer push to `main` cancels the
older CI run, and the older Release run fails; the newer run publishes. A manual
`publish=true` retry follows the same rule for the current head of `main`, so re-run a
failed or cancelled CI run first. CodeQL is not required, because no gate step maps to
it. Only the preflight step gets the job's `actions: read` token, as `CI_EVIDENCE_TOKEN`,
and the gate removes it from every command it runs. `readme:smoke` runs after it.

Repository Settings → Actions → General must allow GitHub Actions to create pull
requests. A `GITHUB_TOKEN`-created PR can require a maintainer to approve its CI
runs; see [GitHub's workflow trigger documentation](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow#triggering-a-workflow-from-a-workflow).

Workflow file:

- [../.github/workflows/release.yml](../.github/workflows/release.yml)

Release auth policy:

- npm Trusted Publishing with GitHub OIDC; the workflow passes no npm token
- each published `@idlekit/*` package requires 2FA and refuses token publishes; the Release workflow is the publish path for every version after the first
- local preflight and dry runs can use `NPM_CONFIG_USERCONFIG=/path/to/.npmrc`

A package that is not on npm yet cannot trust a workflow. Publish its first version locally, then configure Trusted Publishing for this repository and `release.yml` before merging the next release PR.

## Local publish preflight

Use a local publish only for the first version of a package that is not on npm yet. A published package refuses token publishes, so later versions go through the Release workflow.

Keep the token outside the repository and point npm at it explicitly:

```bash
cp .npmrc.publish.example .npmrc.publish.local
# edit .npmrc.publish.local or use any external .npmrc you already manage
NPM_CONFIG_USERCONFIG=$PWD/.npmrc.publish.local bun run release:publish:preflight
```

What `release:publish:preflight` checks:

1. `publish:gate` succeeds
2. `readme:smoke` succeeds
3. `npm whoami` and `npm ping` succeed
4. at least one package version is new, and no unpublished package version is lower than npm `latest`. A version npm already lists under any dist-tag, or none, is skipped; the check reads the package's full version list, not only `latest`

The preflight, the publish, and the manifest rewrite only know the packages listed in `tools/npm-publish-preflight.ts`, `tools/release-lockfile.ts`, `tools/package-manifest.ts`, and the prepare job of `.github/workflows/release.yml`. Add a new package to those lists first.

If preflight passes, publish with the same npm config. npm asks for a one-time password when your account requires 2FA for writes. The example config sets `provenance=true`, which npm supports only in CI, so turn provenance off for this local publish:

```bash
NPM_CONFIG_USERCONFIG=$PWD/.npmrc.publish.local NPM_CONFIG_PROVENANCE=false bun run release:publish
```

Then add the Trusted Publisher and set the package to require 2FA and disallow tokens.

## Public repo notes

- The release workflow is pinned to commit SHAs for third-party GitHub Actions.
- The Sampo action installs cargo-binstall only when none is on `PATH`, and then pipes an installer script from the cargo-binstall `main` branch that downloads `releases/latest`. The CI `changesets` job and both Release jobs run `.github/actions/cargo-binstall` first, which downloads cargo-binstall 1.25.1 and checks its sha256, so that unpinned path never runs. Bump the version and both digests there together.
- cargo-binstall then downloads the `sampo-github-action` binary for the action's own version from the `bruits/sampo` GitHub release. `BINSTALL_STRATEGIES=crate-meta-data` stops the quick-install mirror and source-build fallbacks, and `BINSTALL_DISABLE_TELEMETRY` turns off its install statistics. That binary is not checksum-pinned by this repository, and the publish job runs it with `contents: write` and `id-token: write`. Review a Sampo action bump as a change to the publishing binary.
- Protect `main` and review the release PR and its CI before merging it; merging publishes.

# Sampo configuration for idlekit

Korean version: [README_ko.md](./README_ko.md)

## Changeset authoring rules

Add a changeset when a change affects:

- public package behavior, contracts, outputs, or shipped artifacts
- the user-visible CLI flow or documented commands
- release notes that operators or users should see

You can usually skip a changeset for:

- typo-only documentation edits
- internal test additions
- refactors that do not change package behavior or outputs

### Format

```md
---
npm/@idlekit/cli: patch
---

Short user-facing summary.
```

### Versioning policy

- `patch`: non-breaking fixes and additive UX improvements
- `minor`: additive public capabilities

If a breaking change becomes necessary, prepare a migration path and deprecation plan first.

`tools/changesets.test.ts` checks the package keys, the bump level, the note, and the folder contents.

## Files

- [config.toml](./config.toml): release branch and changelog settings
- [changesets/](./changesets): pending release notes
- [../docs/release-process.md](../docs/release-process.md): public release process guide

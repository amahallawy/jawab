# AgDR-0011: An override for the `semver` advisory in `electron-updater`

**Status**: Proposed · **Date**: 2026-12-17 · **Decided by**: Claude; fixing the audit before other work decided by the owner · **Issue**: #97

## Context

On 2026-12-16 the required "npm audit" check started failing on `main` and on
every pull request. Advisory GHSA-rfgr-cjwv-66j6 (moderate, a slow regular
expression in range parsing) covers `semver` 7.0.0 to 7.8.5. Jawab had 7.7.4,
through `electron-updater` 6.8.11, which pins `~7.7.3`. The patched release is
`semver` 7.8.6.

- **No `electron-updater` 6.x release takes the patch.** 6.8.12 still pins
  `~7.7.3`. The 7.0 line is alpha.
- **The real exposure is low.** `electron-updater` calls `eq`, `gt`, `lt`,
  `parse` and `prerelease` on version strings from the release feed. It does
  not parse ranges, which is where the slow expression is.
- **The check is required**, so nothing merges while it fails.

AgDR-0008 covers the self-update design this dependency serves.

## Options

| Option | For | Against |
|---|---|---|
| **An `overrides` entry: `electron-updater` → `semver` `^7.8.6`** | Smallest change; `electron-updater` stays where it is; a patch release within the same major, and the five functions used are unchanged | We now carry a version `electron-updater` did not declare; must be removed later |
| `npm audit fix --force` | What npm suggests | Downgrades `electron-updater` to 6.6.8, a breaking change on the self-update path |
| Move to `electron-updater` 7.0 alpha | Might take the patch | An alpha on the path that installs updates on users' PCs |
| Ignore the advisory in the audit | No dependency change | Hides this and any later `semver` advisory; weakens a required check |
| Wait for upstream | No change here | Blocks every merge for an unknown time |

## Decision

Add to `package.json`:

```json
"overrides": { "electron-updater": { "semver": "^7.8.6" } }
```

The override is scoped to `electron-updater`, so other packages that need an
older `semver` major are untouched.

One thing to know when repeating this: the first `npm install` after adding
the override left the shared `semver` entry in `package-lock.json` marked
development-only, so a production install (`npm ci --omit=dev`) skipped it
and `electron-updater` could not load it. A second `npm install
--package-lock-only` corrected the mark to `devOptional`. A production
install in a clean folder now has `semver` 7.8.6 and `electron-updater`
loads it.

## Consequences

- The audit passes and merges are unblocked.
- `electron-updater` runs with `semver` 7.8.6 where it asked for `~7.7.3`.
  The app's smoke run covers the update flow with a stand-in updater, so the
  real version comparison is exercised only in a built installer. The
  "Installer" job runs on this pull request because `package.json` changed.
- **Remove the override** when an `electron-updater` release depends on
  `semver` 7.8.6 or later: delete the `overrides` block, run `npm install`,
  and confirm `npm run audit:prod` still passes.
- After any change to `overrides`, check a production install:
  `npm ci --omit=dev` in a clean copy must contain `node_modules/semver`.

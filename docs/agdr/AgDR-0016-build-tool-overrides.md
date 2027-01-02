# AgDR-0016: Overrides for `tar`, `minimatch` and `semver` in the build tools

**Status**: Proposed · **Date**: 2026-12-25 · **Decided by**: Claude; fixing every known problem decided by the owner · **Issues**: #145, #169 (versions updated 2027-01-01)

## Context

GitHub reports open advisories for `tar` up to 8.0.1 and `minimatch` 7.0.0 to
11.0.7. A full `npm audit` also reports the `semver` advisory of AgDR-0011 once
more, in `app-builder-lib`. All of them come only with the tools that build the
installer and the `.vsix` (`electron-builder`, `@vscode/vsce`). Neither the app
nor the extension contains them, so the required "npm audit" check, which
covers what is shipped, passes.

The stable releases in use still ask for the affected versions:
`app-builder-lib` 26.18.1 wants `tar` ^7.5.7, `minimatch` ^10.2.5 and `semver`
~7.7.3; `@vscode/vsce` 4.1.1 wants `minimatch` ^10.2.6. Only the alpha of
`electron-builder` 27 has moved on.

## Options

| Option | For | Against |
|---|---|---|
| **`overrides` for the affected versions only** | Every advisory closed; the tools stay on their stable releases | They run with versions they did not ask for, so their use has to be checked; to be removed later |
| Overrides by package (`app-builder-lib` → `minimatch`) | Shorter | Reaches everything below that package: `glob` 7, `dir-compare` and `filelist` need `minimatch` 3 and 5, which are not affected and work differently |
| `electron-builder` 27 alpha | Asks for the fixed versions itself | An alpha builds the installer that users get |
| `npm audit fix --force` | What npm suggests | Goes back to `electron-builder` 25 |
| Dismiss the alerts | No change | Hides the next one too |

## Decision

```json
"overrides": {
  "electron-updater": { "semver": "^7.8.6" },
  "app-builder-lib": { "semver@7": "^7.8.6" },
  "minimatch@9 || 10": "11.0.25",
  "node-gyp@12": "^13.2.0",
  "tar@7 || 8": "8.2.2"
}
```

A key with a version applies only where that version is asked for, so
`minimatch` 3 and 5 and `semver` 5 and 6 stay as they are.

`tar` and `minimatch` are named exactly. Both get a release every few days, and
a range would have taken the ones published on the day of this change. The
versions first chosen, `tar` 8.1.7 and `minimatch` 11.0.12, had been out for two
weeks, and the lock file was made with `npm install --before=2026-12-12`, so the
packages they bring are as old. See "Update, 2027-01-01" for the versions above.

`node-gyp` is there because of `tar`: version 8 no longer has the streaming
form of `extract` that `node-gyp` 12 calls. `node-gyp` 13 is written for
`tar` 8. Jawab has no native modules, so the installer build loads `node-gyp`
but compiles nothing with it.

## Checked

- The calls the tools make: `tar` `create` with a prefix and `extract` from a
  file with `strip`; `Minimatch` and `minimatch` with `dot` and `matchBase`;
  `node-gyp` 13 loaded and given arguments the way `@electron/rebuild` does.
- `npm run vsix` builds the extension. The "Installer" job builds the installer
  on the pull request, because `package.json` changed.
- A full `npm audit` finds nothing, and `npm ls` shows no invalid version.
- A production install still contains `semver` for `electron-updater`.

Not checked: building macOS or Linux packages, or compiling a native module.
Jawab does neither.

## Consequences

- `node-gyp` 13 asks for Node 24.15 or later (or 22.22.2 or later in 22). An
  older Node prints a warning during `npm install`; nothing else changes.
- **Remove the overrides** when a stable `electron-builder` and `@vscode/vsce`
  ask for the fixed versions: delete the entries, run `npm install`, and
  confirm that a full `npm audit` finds nothing.

## Update, 2027-01-01 (#169)

New advisories reached the exact versions. `tar` is now 8.2.2 and `minimatch`
11.0.25, which fix these:

| Advisory | Package | Affects | Severity |
|---|---|---|---|
| GHSA-4fq2-59rh-c7cw | `tar` | 8.0.0 to 8.1.8 | medium |
| GHSA-q375-c72j-q2hj | `tar` | up to 8.2.0 | low |
| GHSA-p9q2-3w37-w9wr | `minimatch` | 11.0.0 to 11.0.24 | medium |
| GHSA-69rp-mmxg-f33g | `minimatch`, `@isaacs/nonrecursive-glob-match` | 11.0.0 to 11.0.22, 1.0.1 to 1.1.10 | medium |
| GHSA-x3pc-7mcg-p4r2 | `minimatch` | 11.0.8 to 11.0.13 | medium |

`tar` 8.1.9 would close the Dependabot alert but not GHSA-q375-c72j-q2hj, and
8.2.1 has a low advisory of its own that concerns Windows, where the installer
is built (GHSA-h4px-73qx-fmc4).

**Still open.** A full `npm audit` finds nothing, but it reads GitHub's advisory
database. On this day the maintainer's own repositories listed five newer
advisories that the database did not have yet:

| Advisory | Package | Affects | Severity | Fixed in |
|---|---|---|---|---|
| GHSA-3p46-7fcv-8jh8 | `tar` | 7.4.4 to 8.2.3 | medium | 8.2.4 |
| GHSA-3c99-vr5j-vjcc | `tar` | 3.1.3 to 8.2.3 | medium | 8.2.4 |
| GHSA-qxm3-8v55-5657 | `tar` | up to 8.2.3 | low | 8.2.4 |
| GHSA-58cg-cf7x-xrp8 | `minimatch` | 11.0.0 to 11.0.31 | medium | 11.0.33 |
| GHSA-j45f-28x4-x885 | `minimatch` | 11.0.0 to 11.0.30 | low | 11.0.31 |

The owner decided to keep 8.2.2 and 11.0.25 for now. 8.2.4 and 11.0.33 were at
most a day old, and the affected code runs only while Jawab is built or linted,
on its own files and tools. Dependabot will probably report the five once the database has
them; update then.

The versions chosen had been out for five days and one week, not two weeks: no
older version closes what Dependabot and `npm audit` report. The lock file was
made with `npm install --before=2026-12-27T01:00:00Z`, so nothing newer came in.
Besides the two, only `brace-expansion` and `@isaacs/nonrecursive-glob-match`
changed, because `minimatch` asks for them.

Checked again: `tar` `create` with a prefix and `extract` with `strip`;
`minimatch` gives the same answers as 11.0.12 for a set of patterns with `dot`
and `matchBase`; `node-gyp` loads; the `.vsix` builds; a full `npm audit` finds
nothing. `minimatch` 11.0.25 does have a known fault: some patterns with three or
more brace groups match when they should not (isaacs/minimatch issue 371, fixed
later). The file lists of the installer have no such pattern.

Exact versions mean that each new advisory needs a change like this one.

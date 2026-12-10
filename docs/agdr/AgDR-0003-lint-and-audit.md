# AgDR-0003: Lint and dependency audit — ESLint and `npm audit` as CI checks

**Status**: Proposed · **Date**: 2026-12-11 · **Decided by**: Claude, checks requested by the owner · **Issue**: #12

## Context

The only automated check was the test suite. The owner asked for more checks
and README badges, as in `top-visited-posts` (lint, coding standards, JS
lint, security, tests). Jawab is plain JavaScript with no build step: Node
code (`main.js`, `mcp/`, tests), browser code (`ui/`, plain `<script>` tags
sharing one global scope) and `lib/` files loaded by both.

## Options

| Option | For | Against |
|---|---|---|
| **ESLint, recommended rules** | The standard JS linter; named in the workspace code standards; finds real mistakes (undefined names, unused variables) | Cannot see across `ui/` files that share globals |
| ESLint + Prettier | Also fixes formatting | Would reformat every file; a large diff with no behaviour value now |
| Biome | One fast tool for lint and format | Not what the other Company projects use |
| **`npm audit --omit=dev`** | Built into npm; no account or service | Only knows published advisories |
| `npm audit` including dev tools | Covers everything | Red today from the installer tool's build-time dependencies, which never ship |
| Dependabot / CodeQL | Deeper | More setup; CodeQL on a private repo needs a paid plan |

## Decision

- **ESLint 10** with `@eslint/js` recommended rules and `globals`, flat config
  in `eslint.config.mjs`. `npm run lint`. No formatting rules, no Prettier.
- All recommended rules stay on. The 34 findings on adoption were fixed in the
  source, not silenced: 16 backslashes with no effect in regexes, 9 initial
  values that were always overwritten, 2 unused variables, 1 rethrown error
  without `cause`, and window globals used by the smoke-test functions in
  `main.js` (declared there in a `/* global */` comment).
- For `ui/`, `no-undef` is off and unused top-level names are not reported,
  because each file uses names defined in another `<script>`.
- **`npm audit --omit=dev --audit-level=moderate`** (`npm run audit:prod`) on
  pull requests, pushes to `main` and weekly.
- Both workflows run on `ubuntu-latest`: neither depends on Windows, and
  Linux minutes cost half as much on a private repo. Actions are pinned to
  commit SHAs with read-only permissions.
- README badges for CI, Lint, Security and Release, plus static version and
  platform badges.

## Consequences

- Marker 1 for a pull request now means CI, Lint and Security green (and
  Installer when it runs).
- The regex edits touched `lib/mask.js` and `lib/allowlist.js`. They only
  remove `\` before `/` inside character classes, which matches the same
  characters; the 215 tests, most of them on masking and the allow-list, pass.
- Workflow badges on a private repo render only for signed-in users with
  access. The version badge is static and must be bumped in the release PR.
- Build-time advisories are not checked by CI. Review `npm audit` by hand
  when upgrading `electron-builder`.
- Revisit Prettier, and converting `ui/` to modules so lint can see across
  files, as separate decisions.

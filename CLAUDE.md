# Project: api-tester

Inherits workspace rules from `Company/CLAUDE.md`. This file defines the
project-specific concretions.

**Published to:** https://github.com/amahallawy/jawab (public, MIT, since 2026-12-11)
**Default branch:** main (released and release-ready code)
**Test branch:** dev (updates under test; every other branch merges here)

## Merge policy — concrete markers

**Marker 1 (automated review) — all of:**

- `ci.yml` (job "Test"), `lint.yml` (job "ESLint") and `security.yml` (job
  "npm audit") green on the PR's HEAD SHA; for a PR into `main`, also
  `source-branch.yml` (job "Merges from dev").
- Claude's code-reviewer persona reviewed the diff with no blocking issues.

**Marker 2 (explicit authorization):**

- `lgtm` / `approved` comment on the PR by the repo owner.

### Current state: active

PR-first workflow is in use: every change goes through a PR from a
`{type}/#{issue}-{description}` branch, except the `dev` to `main` PR.
`gh pr merge` requires both markers.
`main` and `dev` are protected on GitHub: changes only through pull requests,
the Test, ESLint and npm audit checks must pass, no force-pushes, no deletion,
and the rules apply to the owner too. `main` also requires "Merges from dev",
which fails for any source branch but `dev` (AgDR-0014). No approving review
is required (single maintainer). The Company `block-main-push.sh` hook also blocks
Claude-initiated commits and pushes to `main`; it does not cover `dev`, so
there only GitHub's protection stops a direct push.

### Branch flow: `dev`, then `main`

The owner decided on 2026-12-23 that updates are tested on `dev` before
`main` (#117), that only `dev` merges into `main`, and that every new branch
merges only into `dev` (#119). There are no exceptions, urgent fixes included.
The steps below are how Claude set that up (AgDR-0013, AgDR-0014):

1. Branch from `origin/dev` and open the PR against `dev`
   (`gh pr create --base dev`; without `--base`, GitHub picks `main`).
2. Test the updates together on `dev`.
3. When they pass, open a PR from `dev` to `main`. Merge it with a **merge
   commit**, never squash or rebase: those give `main` different commits from
   `dev`, and later PRs between them can conflict.

- Both markers apply to every PR, into `dev` and into `main`.
- Never open a PR into `main` from another branch, or into another working
  branch. If one targets `main` by mistake: `gh pr edit <N> --base dev`.
- Branch protection matches the "Merges from dev" job by name: renaming it
  without updating the protection blocks every merge into `main`.
- "Closes #N" closes an issue only when it reaches `main`, so list the issues
  again in the `dev` to `main` PR.
- The repo deletes a PR's branch on merge. `dev` must survive that, so never
  pass `--delete-branch` when merging `dev`, and keep its deletion blocked on
  GitHub.

### History before 2026-12-11

The public repo was created from a cleaned copy of the history when the
project went public (the owner's personal email was replaced by the GitHub
no-reply address in every commit). The original repo is the private
`amahallawy/jawab-archive`; issues and pull requests numbered 1 to 23 live
there. Numbers in older commit messages ("Closes #8", "Merge pull request
#9") refer to the archive, not to this repo's issues. Commit with the
no-reply address (`git config user.email` in this checkout is already set).

## Status report

This project reports to Company through `.company/status.yaml` (goal, due, progress, health, blockers, next release). Keep it valid and update it at least every 14 days — `gh pr create` is blocked otherwise.

- Check: `python <Company root>/.claude/skills/project-status/status.py check`
- Create / update: `/project-status` (asks the owner for goal, due date and health)

## Release

SemVer (first release: 0.1.0), `package.json` `version` is the only version
source, and `CHANGELOG.md` (Keep a Changelog) is the changelog. Company's
`projects.yaml` must declare `release.bar: build` to match.

- The installer is built by `.github/workflows/release.yml`, never locally:
  the owner's PC has Smart App Control on, which blocks the unsigned build
  step (AgDR-0002). Do not suggest turning Smart App Control off.
- To release: release PR (changelog heading, `npm version X.Y.Z --no-git-tag-version`,
  the static version badge in README) into `dev`, then the `dev` to `main` PR.
  Tag the merged commit on `main`, never one on `dev`:
  `git fetch origin && git tag vX.Y.Z origin/main && git push origin vX.Y.Z`.
  The tag builds the installer and publishes the GitHub release.
- The same tag also publishes the `.vsix` to the Visual Studio Marketplace,
  but only once the repository variable `MARKETPLACE_PUBLISH` is `true`
  (AgDR-0007). It uses GitHub trusted publishing: never add a publishing
  token or secret. The owner's one-time steps are in `docs/marketplace.md`.
- A PR that touches `package.json`, `package-lock.json` or `release.yml`
  also runs the "Installer" job; treat it as part of Marker 1 for that PR.
- The installed desktop app updates itself from GitHub releases (AgDR-0008).
  Each release must carry `latest.yml` and the installer's `.blockmap`; never
  delete or replace a published release's files. Updates are unsigned by the
  owner's decision: do not change `win.verifyUpdateCodeSignature`, add
  silent downloads or installs, or move the update feed without the owner's
  say-so.

## Project-specific conventions

- **Stack:** Electron app (`main.js`, `preload.js`, `index.html`, `ui/`) plus a
  standalone stdio MCP server (`mcp/server.mjs`). Plain JavaScript, no build step.
- **Layout:** shared request logic lives in `lib/` and is reused by the app,
  the MCP server and the VS Code extension. Keep it free of Electron, VS Code
  and DOM calls.
- **VS Code extension:** `vscode/` (manifest, `extension.js`, `bridge.js`).
  It hosts the app's own `index.html` + `ui/` in a webview and runs
  `lib/host.js`, the same bridge `main.js` runs. Anything the interface asks
  the privileged side to do goes in `lib/host.js`, never in `main.js` or
  `extension.js` alone. `npm run vsix` packages it; `npm run test:vscode`
  runs it inside the installed VS Code (not in CI). ESLint's config is
  protected by a hook, so new folders declare their globals in a
  `/* global */` comment.
- **Tests:** Node's built-in runner, `npm test` (`test/*.test.js`). Some tests
  assume Windows paths, so CI runs on `windows-latest`.
- **User data** lives in `%APPDATA%\api-tester\data`, never in the repo
  (`data/` and `mcp-config.json` are gitignored).
- **MCP security model** (host allow-list, secret masking, file-upload
  directories) is documented in `mcp/README.md`. Any change to `mcp/guard.js`,
  `lib/mask.js`, `lib/allowlist.js`, `lib/host.js`, `lib/updates.js`, `lib/practice.js` or
  `vscode/mcp-definition.js` triggers the security-auditor persona. The
  VS Code extension offers the MCP server only behind `jawab.mcp.enabled`
  (default off, application scope): do not change that default or scope
  without the owner's say-so (AgDR-0006).
- **Decisions:** AgDRs go in `docs/agdr/AgDR-NNNN-<slug>.md`.

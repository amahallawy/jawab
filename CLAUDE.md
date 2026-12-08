# Project: api-tester

Inherits workspace rules from `Company/CLAUDE.md`. This file defines the
project-specific concretions.

**Published to:** https://github.com/amahallawy/api-tester (private)
**Default branch:** main

## Merge policy — concrete markers

**Marker 1 (automated review) — all of:**

- `ci.yml` (job "Test") green on the PR's HEAD SHA.
- Claude's code-reviewer persona reviewed the diff with no blocking issues.

**Marker 2 (explicit authorization):**

- `lgtm` / `approved` comment on the PR by the repo owner.

### Current state: active

PR-first workflow is in use: every change goes through a PR from a
`{type}/#{issue}-{description}` branch. `gh pr merge` requires both markers.
The repo is private, so GitHub branch protection may not be available on the
current plan; the Company `block-main-push.sh` hook still blocks
Claude-initiated commits and pushes to `main`.

## Status report

This project reports to Company through `.company/status.yaml` (goal, due, progress, health, blockers, next release). Keep it valid and update it at least every 14 days — `gh pr create` is blocked otherwise.

- Check: `python <Company root>/.claude/skills/project-status/status.py check`
- Create / update: `/project-status` (asks the owner for goal, due date and health)

## Release

`projects.yaml` declares `release.bar: none` while the app is a prototype.
On the first release, switch it to `build` (SemVer, `package.json` `version`
as the only source) and add a Keep a Changelog `CHANGELOG.md` in the same PR.

## Project-specific conventions

- **Stack:** Electron app (`main.js`, `preload.js`, `index.html`, `ui/`) plus a
  standalone stdio MCP server (`mcp/server.mjs`). Plain JavaScript, no build step.
- **Layout:** shared request logic lives in `lib/` and is reused by both the
  app and the MCP server. Keep it free of Electron and DOM calls.
- **Tests:** Node's built-in runner, `npm test` (`test/*.test.js`). Some tests
  assume Windows paths, so CI runs on `windows-latest`.
- **User data** lives in `%APPDATA%\api-tester\data`, never in the repo
  (`data/` and `mcp-config.json` are gitignored).
- **MCP security model** (host allow-list, secret masking, file-upload
  directories) is documented in `mcp/README.md`. Any change to `mcp/guard.js`,
  `lib/mask.js` or `lib/allowlist.js` triggers the security-auditor persona.
- **Decisions:** AgDRs go in `docs/agdr/AgDR-NNNN-<slug>.md`.

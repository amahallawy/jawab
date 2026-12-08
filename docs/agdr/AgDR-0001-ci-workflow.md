# AgDR-0001: CI — GitHub Actions running `npm test` on Windows

**Status**: Proposed · **Date**: 2026-12-09 · **Decided by**: Claude, CI requested by the owner · **Issue**: #1

## Context

The repo had no CI, so Marker 1 of the merge policy could only be a manual
review. The owner asked for a CI workflow that runs the test suite. The suite
uses Node's built-in test runner (215 tests, about 15 s locally), never starts
Electron, and three MCP test files assume Windows paths (`%APPDATA%`). The app
targets Windows.

## Options

| Option | For | Against |
|---|---|---|
| **GitHub Actions, `windows-latest`** | Same OS as the target and the Windows-specific tests; no extra service | Windows minutes count double on a private repo |
| GitHub Actions, `ubuntu-latest` | Cheapest and fastest runner | Windows-path tests would need rewriting or skipping |
| Matrix (Windows + Ubuntu) | Catches platform drift | Doubles the cost for an app that only ships on Windows |
| No CI, manual review | Free | Nothing checks a PR's HEAD automatically |

## Decision

- **GitHub Actions** workflow `.github/workflows/ci.yml`, job "Test", on every
  pull request and every push to `main`.
- Runs on **`windows-latest`** with Node 24: `npm ci`, then `npm test`.
- `ELECTRON_SKIP_BINARY_DOWNLOAD=1`, because the tests never launch Electron.
- Actions pinned to commit SHAs (`actions/checkout` v7.0.1,
  `actions/setup-node` v7.1.0, the same pins as other Company projects);
  the job has read-only repository access and does not persist credentials.
- Once green, the "Test" job becomes Marker 1 in `CLAUDE.md`.

## Consequences

- Every PR gets an automatic test run; a red run blocks the merge.
- Revisit an Ubuntu job if the app starts shipping on macOS or Linux.
- Packaging the installer is not covered; add a build step when the first
  release introduces one.

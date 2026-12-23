# AgDR-0014: How "only `dev` merges into `main`" is enforced

**Status**: Proposed · **Date**: 2026-12-23 · **Decided by**: Claude; the rule itself decided by the owner · **Issue**: #119

## Context

The owner decided that `dev` is the only branch that merges into `main`, and
that every other branch merges into `dev`. This replaces the urgent-fix path in
AgDR-0013. GitHub's branch protection can require pull requests and checks, but
it cannot limit which branch a pull request comes from.

## Options

| Option | For | Against |
|---|---|---|
| **A required check that fails unless the source is this repo's `dev`** | GitHub blocks the merge, for the owner too; the message says what to do | One more small workflow; a pull request that edits the workflow could weaken it |
| The same check on `pull_request_target` | The pull request cannot edit the check it is judged by | Runs with the base repository's rights, which is more risk than this check needs |
| Make `dev` the default branch | New pull requests target `dev` by themselves | Blocks nothing; visitors would see untested work first, and issues would close before release |
| Written rule only | No setup | Nothing stops a mistake |

## Decision

- `.github/workflows/source-branch.yml`, job "Merges from dev", runs on pull
  requests into `main` and is a required check there.
- A branch called `dev` in a fork does not pass.
- `main` stays the default branch.

## Consequences

- An urgent fix goes through `dev` too, so it ships with whatever else is on
  `dev`. Keep `dev` close to releasable.
- GitHub still suggests `main` for a new pull request. Choosing it by mistake
  fails the check; changing the base branch to `dev` fixes it.
- Branch protection matches the job by its name. Renaming "Merges from dev"
  without updating the protection blocks every merge into `main`.
- A pull request into another working branch is not blocked; the rule against
  it is written in `CLAUDE.md`.

# AgDR-0013: How updates move from `dev` to `main`

**Status**: Proposed · **Date**: 2026-12-23 · **Decided by**: Claude; the `dev` branch and its protection decided by the owner · **Issue**: #117

> The urgent-fix path below was replaced the same day: the owner decided that
> only `dev` merges into `main` (AgDR-0014).

## Context

The owner asked for a `dev` branch that holds updates under test before they
reach `main`. Until now every pull request went straight to `main`. That left
three things to settle: how `dev` is merged into `main`, what an urgent fix
does, and which checks run on `dev`.

- The repo deletes a pull request's branch when it is merged.
- Releases are built from version tags, not from a branch (AgDR-0002).
- The landing page is published from `main` (AgDR-0009).

## Options

| Question | Option | For | Against |
|---|---|---|---|
| `dev` into `main` | **Merge commit** | Both branches share the same commits, so the next merge starts clean | More merge commits in the history |
| | Squash or rebase | Tidier history on `main` | `main` gets different commits from `dev`; later pull requests repeat old changes and can conflict |
| Urgent fix | **Branch from `main`, then merge `main` back into `dev`** | Ships without waiting for untested work on `dev` | An extra pull request, and `dev` lacks the fix until it is merged |
| | Always through `dev` | One path | A fix waits for, or ships with, everything else under test |
| Checks on `dev` | **Same three as `main`, on pull requests and on pushes** | Tests the merged result, where two good changes can break each other | One more run after each merge |
| | Pull requests only | Fewer runs | A break caused by the combination shows up only at the `main` pull request |

## Decision

- Work goes by pull request into `dev`, then by a `dev` to `main` pull request
  merged with a merge commit.
- An urgent fix may go straight to `main`, which is then merged into `dev`.
- "Test", "ESLint" and "npm audit" run on pushes to `dev` as well as `main`.
  This extends the triggers in AgDR-0001 and AgDR-0003.
- Release tags go on `main` only. The landing page still publishes only from
  `main`.

## Consequences

- `dev` has the same GitHub protection as `main`. Blocking its deletion is what
  keeps it alive when it is merged into `main`.
- GitHub still offers squash and rebase in the merge menu; nothing enforces the
  merge commit.
- GitHub picks `main` as the target of a new pull request, so `dev` has to be
  chosen each time.
- An issue closes when its change reaches `main`, not `dev`.

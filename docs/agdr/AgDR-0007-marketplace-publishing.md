# AgDR-0007: Publishing the VS Code extension to the Visual Studio Marketplace

**Status**: Proposed · **Date**: 2026-12-12 · **Decided by**: Claude; plan agreed with the owner · **Issue**: #11

## Context

The extension has shipped as a `.vsix` attached to each GitHub release since
0.2.0. The owner's goal is a Marketplace listing, so that it installs and
updates from the Extensions view.

Two facts from Microsoft's publishing guide (read 2026-12-12) shape this:

- Global Azure DevOps personal access tokens were retired on 2026-12-01. A
  `VSCE_PAT` secret, the method most guides still show, is no longer a way in.
- The Marketplace accepts **Trusted Publishing** from GitHub Actions: the
  publisher registers a repository and a workflow file, the job asks GitHub
  for an OIDC token and `vsce publish --oidc` exchanges it for a credential
  that lasts 15 minutes. Nothing is stored in the repository.

The publisher account itself can only be created by the owner, signed in with
a Microsoft account. Its ID cannot be changed afterwards. The manifest already
says `amahallawy`, and the owner confirmed that ID.

## Options

**How a version reaches the Marketplace**

| Option | For | Against |
|---|---|---|
| **A job in `release.yml` using Trusted Publishing** | No secret to store, leak or rotate; the Marketplace gets the same file the GitHub release carries; no manual step per release | Cannot be exercised until the publisher exists; one more job to keep working |
| Upload each `.vsix` by hand on the publisher page | Nothing to build | A manual step on every release, easy to forget; the listing drifts behind the releases |
| A stored token (`VSCE_PAT`) | What most guides describe | Retired by Microsoft on 2026-12-01 |

**What the job publishes**

| Option | For | Against |
|---|---|---|
| **The `.vsix` the Installer job built (`--packagePath`)** | One build per release: the file that was tested is the file that is listed | The publish job depends on the artifact |
| Build again in the publish job | Self-contained job | A second build that nothing tested |

**How it stays off until the publisher exists**

| Option | For | Against |
|---|---|---|
| **A repository variable, `MARKETPLACE_PUBLISH`, that must be `true`** | Tags keep working today; turning it on is one setting and needs no commit | One more thing to remember (documented) |
| Add the job only once the publisher exists | No dormant job | A second workflow pull request later, written at the moment of the first real publish |

## Decision

- `release.yml` gets a third job, **Publish to the Marketplace**. It runs only
  on a version tag, only after the GitHub release job succeeded, and only when
  the repository variable `MARKETPLACE_PUBLISH` is `true`.
- It is the only job with `id-token: write`. It checks out the tag, installs
  the lockfile's dependencies without running install scripts, downloads the
  release's `.vsix` and runs the lockfile's own `vsce`
  (`vsce publish --oidc --packagePath …`). It does not use `npx`, so the tool
  that holds the credential is the pinned one.
- No secret is added to the repository.
- A failed Marketplace publish does not undo the GitHub release. The job can
  be re-run; the Marketplace refuses a version it already has, so a re-run
  cannot publish twice.
- The listing metadata lives in `vscode/package.json`: categories `Testing`
  and `Other`, keywords, banner colour (the icon's navy, `#2b3a78`), issue and
  home page links, and questions pointed at GitHub issues.
- The extension README shows one screenshot by an absolute `https` URL (the
  Marketplace rejects other image URLs). `npm run test:vscode --
  --screenshot=<file>` takes it from the real extension, so it can be
  refreshed.
- The owner's steps are in [`docs/marketplace.md`](../marketplace.md).

## Consequences

- The first real publish is the first time the job runs. If it fails, the
  GitHub release is already out and the fallback is the manual upload
  described in `docs/marketplace.md`.
- Publishing puts the MCP server in more hands. Its exposure does not change:
  it is still offered only behind `jawab.mcp.enabled` (default off,
  application scope, AgDR-0006). This change touches none of those files.
- The Marketplace shows the extension README and the changelog, so both are
  now public-facing copy.

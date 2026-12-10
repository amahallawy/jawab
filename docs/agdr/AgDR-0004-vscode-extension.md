# AgDR-0004: VS Code extension — the existing interface in a panel, on a shared host module

**Status**: Proposed · **Date**: 2026-12-11 · **Decided by**: Claude; approach agreed with the owner · **Issue**: #14

## Context

The owner wants Jawab as a VS Code extension with the desktop app's
functionality. Two facts shaped the design:

- The interface (`index.html`, `ui/`) talks to the privileged side through
  eight calls only (`window.api`: send, cancel, read and write a document,
  three file dialogs, a change notification). Everything else is in `lib/`,
  which has no Electron or DOM code.
- The unsigned installer does not run on a PC with Smart App Control (the
  owner's). An extension is JavaScript inside VS Code, so it does.

The owner assumed the extension could not include the MCP server. It can:
VS Code lets an extension register MCP servers
(`vscode.lm.registerMcpServerDefinitionProvider`). It is still left out of
this step, because the allow-list and masking need their own review there.

## Options

| Option | For | Against |
|---|---|---|
| **Host the existing interface in a webview panel** | Small; one interface to maintain; everything the app does works on day one | Looks like the desktop app inside VS Code, not like a built-in feature |
| Native rewrite (tree view, custom editors per request) | Feels like VS Code | Several times the work; a second interface to keep in step |
| Separate repo for the extension | Independent releases | `lib/` and `ui/` would be copied and drift |
| Copy the handler logic from `main.js` into the extension | No change to `main.js` | Two copies of request validation and the store rules, one of them untested |

## Decision

Three steps; this record covers **step 1**.

1. **Jawab in a panel** (this change).
2. Native touches: a sidebar tree of collections, VS Code theme colours.
3. Register the MCP server with VS Code, with a security review.

Step 1:

- **Same repo.** `vscode/` holds the manifest, `extension.js` (extension
  host), `bridge.js` (runs in the webview and defines `window.api`) and
  `webview-html.js` (turns `index.html` into the webview page).
- **`lib/host.js` is the bridge's other end, shared.** The handler logic that
  was in `main.js` (request validation, document names, size limit, revision
  check, conflict result, the file watcher, the three dialogs' file handling)
  moved there unchanged. `main.js` maps its IPC channels onto it;
  `extension.js` maps webview messages onto it. The caller supplies only the
  dialogs. `call()` runs a fixed list of seven names and refuses anything else.
- **Same data folder** as the desktop app and the MCP server
  (`%APPDATA%\api-tester\data`, from `mcp/config.js`). The store's revision
  check and lock already handle more than one writer.
- **Webview policy:** `default-src 'none'`; scripts and styles only from the
  extension's own files (no inline script, no eval); no `connect-src`, so the
  page itself cannot reach the network. Requests go out from the extension
  host through `lib/executor.js`, as in the app.
- **Packaging:** `npm run vsix` stages `vscode/` plus the app files into
  `dist/vscode-ext/` and runs `@vscode/vsce` (new dev dependency). The version
  is taken from the root `package.json`, so there is still one version source.
  The release workflow attaches the `.vsix` next to the installer.
- **Distribution:** `.vsix` on the GitHub release. No Marketplace listing: it
  needs a publisher account and would make a private project public.
- **Testing:** unit tests for `lib/host.js` and the page builder run in CI.
  `npm run test:vscode` runs the extension in the VS Code installed on the
  machine, with a throwaway profile and data folder: the panel loads under the
  webview policy, sends a request to a local server and writes history. It is
  not in CI.

## Consequences

- `main.js` lost about 120 lines; the desktop app's smoke run exercises the
  shared module on every release build.
- A change to what the interface may ask for is made once, in `lib/host.js`.
  Its tests are the place for new cases.
- The extension and the desktop app can be open together on the same data; a
  conflicting write is refused and the interface reloads, as with the MCP
  server today.
- The panel keeps the app's dark colours whatever the VS Code theme (step 2).
- Small per-view settings (sidebar width, active tab) use the webview's
  `localStorage`, which VS Code may clear; the data files are not affected.
- The in-VS Code test needs VS Code on the machine, so a webview regression
  would only be caught when someone runs it. Adding it to CI with
  `@vscode/test-electron` is a later decision.
- `bridge.js` exposes one test-only function (`window.__jawabReport`), which
  posts a message the extension ignores unless a test is listening.

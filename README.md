# Jawab (جواب)

<img src="assets/brand/jawab-logo.png" alt="Jawab logo" width="360">

Jawab is Arabic for "answer". It is a small Postman-style desktop app for sending HTTP and GraphQL requests, built
with Electron. It ships with an MCP server so AI agents (Claude Code, Claude
Desktop, Cursor, VS Code) can send requests, run saved requests and manage
collections through the same data the app uses.

Status: first release (v0.1.0), Windows only. See [`CHANGELOG.md`](CHANGELOG.md).

The repo is `amahallawy/jawab` (it was `api-tester`; GitHub redirects the old
address). Some internal names still say `api-tester` on purpose: the npm
package, the data folder and the MCP server id.

## Install

1. Open the [latest release](https://github.com/amahallawy/jawab/releases/latest)
   and download `Jawab-Setup-<version>.exe`.
2. Run it. It installs for the current user only, without admin rights, into
   `%LOCALAPPDATA%\Programs\Jawab`, and adds Start menu and desktop shortcuts.
3. Remove it from Windows Settings, Apps, Installed apps.

The installer is not code-signed yet:

- Windows SmartScreen shows a warning on first run. Choose "More info", then
  "Run anyway".
- On a PC where **Smart App Control** is on, Windows blocks unsigned apps
  completely, so the installer will not run there. Run Jawab from source on
  that PC instead (see below).

There is no auto-update. To upgrade, install the newer setup file over the old one.

## Features

- Requests with headers, query params, auth (Basic, Bearer, API key, OAuth2) and bodies
- Collections, environments and `{{variable}}` chaining
- Response extraction into variables, history, cookies
- cURL import and export, GraphQL with schema fetch
- MCP server with a host allow-list and secret masking (see [`mcp/README.md`](mcp/README.md))

## Run from source

Needs Node.js 24.

```bash
npm ci
npm start        # the desktop app
npm run mcp      # the MCP server (stdio)
```

App data is stored in `%APPDATA%\api-tester\data`, for the installed app and
for a run from source alike, so both show the same collections.

## MCP server

From source, point your MCP client at `node <repo>\mcp\server.mjs`.

The installed app carries the same server and can run it without a separate
Node install, using `Jawab.exe` as the runtime:

```json
{
  "mcpServers": {
    "api-tester": {
      "command": "C:\\Users\\<you>\\AppData\\Local\\Programs\\Jawab\\Jawab.exe",
      "args": ["C:\\Users\\<you>\\AppData\\Local\\Programs\\Jawab\\resources\\app\\mcp\\server.mjs"],
      "env": { "ELECTRON_RUN_AS_NODE": "1" }
    }
  }
}
```

The allow-list, secret masking and the rest of the security model are in
[`mcp/README.md`](mcp/README.md).

## Build the installer

```bash
npm run dist     # writes dist\Jawab-Setup-<version>.exe
```

Releases are built on GitHub, not on a developer PC: pushing a `vX.Y.Z` tag
runs `.github/workflows/release.yml`, which builds the installer and publishes
the release. A local `npm run dist` fails on a PC with Smart App Control on,
because the build has to run an unsigned helper. The reasoning is in
[`docs/agdr/AgDR-0002-windows-installer.md`](docs/agdr/AgDR-0002-windows-installer.md).

## Test

```bash
npm test
```

CI runs the same suite on every pull request (`.github/workflows/ci.yml`).
A pull request that changes packaging also builds the installer and
smoke-tests the packaged app.

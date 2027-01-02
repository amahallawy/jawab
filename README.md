# Jawab (جواب)

[![CI](https://github.com/amahallawy/jawab/actions/workflows/ci.yml/badge.svg)](https://github.com/amahallawy/jawab/actions/workflows/ci.yml)
[![Lint](https://github.com/amahallawy/jawab/actions/workflows/lint.yml/badge.svg)](https://github.com/amahallawy/jawab/actions/workflows/lint.yml)
[![Security](https://github.com/amahallawy/jawab/actions/workflows/security.yml/badge.svg)](https://github.com/amahallawy/jawab/actions/workflows/security.yml)
[![Release](https://github.com/amahallawy/jawab/actions/workflows/release.yml/badge.svg)](https://github.com/amahallawy/jawab/actions/workflows/release.yml)
[![Version 0.10.0](https://img.shields.io/badge/version-0.10.0-2B3A78.svg)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-3fb950.svg)](LICENSE)
[![Platform: Windows](https://img.shields.io/badge/platform-Windows-6C63D0.svg)](#install)
[![VS Code Marketplace](https://img.shields.io/badge/VS%20Code-Marketplace-007ACC.svg)](https://marketplace.visualstudio.com/items?itemName=amahallawy.jawab)
[![MCP server included](https://img.shields.io/badge/MCP-server%20included-F0607C.svg)](mcp/README.md)

<img src="assets/brand/jawab-logo.png" alt="Jawab logo" width="360">

**Website:** <https://amahallawy.github.io/jawab/> · **بالعربي:** <https://amahallawy.github.io/jawab/ar/>

**Your first API lesson, inside VS Code, in English or Arabic, with no account.**

Jawab is Arabic for "answer". It is a small Postman-style tool for sending
HTTP and GraphQL requests, with a first lesson for people new to APIs. It comes
in three forms that share one set of collections, environments and history:

- a **desktop app** for Windows, built with Electron;
- a **VS Code extension**, with your collections in the sidebar and requests
  opening in an editor tab;
- an **MCP server**, so AI agents (Claude Code, Claude Desktop, Cursor,
  VS Code) can send requests, run saved requests and manage collections.

Status: early release, Windows only (desktop app) or any platform VS Code runs on (extension). See [`CHANGELOG.md`](CHANGELOG.md).

Jawab started as a prototype called `api-tester`. Some internal names still
say so on purpose, because changing them would move saved data or break
existing setups: the data folder and the MCP server id.

## New to APIs?

![The first lesson in Jawab, inside VS Code: step 1 of 5 is ticked, and the 200 OK answer below it shows a list of books](docs/images/vscode.png)

While you have no collections, the first screen links to the lesson in English
and in Arabic, and it opens in the language of the link you choose. After that,
open the **Learn** tab in the sidebar and choose **Start lesson**. "Your first
API" has five steps: send a request, filter with a parameter, read an error,
send data and use a token. You work in the real request editor.

It needs no internet, because its requests go to a practice server that Jawab
runs on your own computer.

## English or Arabic

Choose **English** or **العربية** in the language menu in the top bar. The
whole interface changes at once, the lesson included, and what you are working
on stays open. In Arabic the layout runs right to left.

API terms such as Headers, Body and JSON stay in English, and so do some
detailed messages, such as the notes after an import. A server's own messages
are shown as they arrive. The language never changes the requests you send.

Until you choose, Jawab starts in Arabic when your system, or VS Code for the
extension, is in Arabic, and in English otherwise.

## Install

1. Open the [latest release](https://github.com/amahallawy/jawab/releases/latest)
   and download `Jawab-Setup-<version>.exe`.
2. Run it. It installs for the current user only, without admin rights, into
   `%LOCALAPPDATA%\Programs\jawab`, and adds Start menu and desktop shortcuts.
3. Remove it from Windows Settings, Apps, Installed apps.

The installer is not code-signed yet:

- Windows SmartScreen shows a warning on first run. Choose "More info", then
  "Run anyway".
- On a PC where **Smart App Control** is on, Windows blocks unsigned apps
  completely, so the installer will not run there. Run Jawab from source on
  that PC instead (see below).

### Updates

The version you are running is shown beside the Jawab name in the top bar.

The installed app looks for a newer release on GitHub shortly after it starts.
When there is one, a bar under the top bar says so:

- **Update** downloads it. Nothing is downloaded before you click.
- **Restart now** installs it and opens Jawab again. If you choose **Later**,
  it installs when you next close the app.
- **Help > Check for Updates** looks on demand. **Help > Check for Updates
  Automatically** switches the check at startup off or on. (Press Alt to show
  the menu bar.)

The download is checked against the hash published with the release. It is not
checked against a code signature, because the installer is not signed yet.

Versions up to 0.4.1 cannot update themselves: install the newer setup file
over the old one once. Running from source never checks for updates.

## Features

- Requests with headers, query params, auth (Basic, Bearer, API key, OAuth2) and bodies
- Collections, environments and `{{variable}}` chaining
- Response extraction into variables, history, cookies
- cURL, Postman and OpenAPI import, cURL export, GraphQL with schema fetch
- An interface in English or Arabic, with a first lesson for people new to APIs
- MCP server with a host allow-list and secret masking (see [`mcp/README.md`](mcp/README.md))

## Starting from an OpenAPI file

If your API describes itself with OpenAPI 3.0 or 3.1, Jawab can turn that file
into a collection and an environment. This works in the desktop app and in the
VS Code extension.

1. Get the file as JSON. FastAPI serves it at `/openapi.json`, for example
   `http://localhost:8000/openapi.json`. Save it on your PC.
2. In Jawab, open the **Collections** tab, click **Import** and choose the file.
3. If the file does not say where the API runs, Jawab asks. Type the address,
   such as `http://localhost:8000`.
4. Fill in the tokens or passwords that the summary names. They are variables
   in the new environment.

**What comes across:** one request for each operation, in folders by tag; the
address; path, query and header parameters; JSON, form, file-upload and text
bodies; and Bearer, Basic, API key and OAuth 2 (client credentials) auth. For
other OAuth 2 logins, get a token first and put it in the variable.

Where the file gives no example, a body or a parameter is filled with sample
values, so check them before you send. Optional parameters and form fields
are added but switched off. A value in the path, such as `/books/{book_id}`,
is never invented: set the variable `book_id` yourself.

**What does not:** YAML files and Swagger 2.0 files (convert them to
OpenAPI 3 in JSON first), cookie parameters, callbacks, webhooks, references
to other files, descriptions and response documentation. Jawab lists what it
did not import after each import.

## Coming from Postman

You can bring your Postman collections and environments into Jawab. This
works in the desktop app and in the VS Code extension.

1. In Postman, export the collection as "Collection v2.1".
2. Export each environment you use.
3. In Jawab, open the **Collections** tab and click **Import**. Do this once
   for each file, and import the environment first.

**What comes across:** folders and requests, in the same order; headers and
query parameters; raw, form, URL-encoded and GraphQL bodies; Bearer, Basic,
API key and OAuth 2 (client credentials) auth; and variables. A request that
uses its folder's or collection's auth gets a copy of it.

**What does not:** scripts, saved example responses, descriptions, binary file
bodies, auth types other than the four above, OAuth 2 grants other than
client credentials, requests whose method Jawab cannot send (they are
skipped), Postman's built-in variables such as `{{$guid}}` (left as text),
variables set on a folder or a single request, and per-request protocol
settings other than "follow redirects". A file field in a form-data body
needs its file chosen again. Jawab lists what it did not import after each
import, so you can see what to check.

Some things to know:

- Postman exports the initial value of a variable, not the value you typed on
  your own PC. Secrets, such as tokens and passwords, may arrive empty. Fill
  them in after the import.
- A collection's own variables become a new environment with the collection's
  name. Jawab has one active environment at a time. If you used both a
  collection's variables and a Postman environment, copy the few collection
  variables into the environment you use.
- A Postman globals file adds its variables to Jawab's Globals. A variable
  that already exists there is not changed.
- When an imported environment becomes the active one, its values take
  priority over Globals with the same name, and Jawab lists those names.
- A path variable such as `/users/:id` that has a value is written into the
  URL. One without a value stays as `:id` and is listed.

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

## VS Code extension

Jawab also runs inside VS Code. Install it from the
[Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=amahallawy.jawab) (search
for "Jawab" in the Extensions view, publisher Ahmed Mahallawy), then click the
Jawab icon in the activity bar, or run **Jawab: Open** from the Command
Palette. Each release also carries the same
extension as `jawab-<version>.vsix` (Extensions view, `...` menu, "Install
from VSIX...").

- The **Jawab icon in the activity bar** opens a Collections view. Click a
  request there and it opens in the Jawab tab; the view updates when the
  data changes, whichever of the three wrote it. While it is empty, it has a
  button for the first lesson in each language. **Jawab: Open First Lesson**
  opens the lesson at any time, in the language in use.
- The tab is the same interface and the same engine as the desktop app, and
  it uses the same data folder, so both show the same collections,
  environments and history.
- It takes its colours and fonts from your VS Code theme, light or dark.
- It is plain JavaScript inside VS Code, so it also runs on a PC where
  Smart App Control blocks the unsigned installer.
- It can offer **Jawab's MCP server to VS Code's chat agent**, with no MCP
  config file to write. This is off by default: turn on the
  `jawab.mcp.enabled` setting, and review the allow-list first with
  **Jawab: Open MCP Allow-List**. The server and its rules are the same as
  described in [`mcp/README.md`](mcp/README.md); a workspace cannot switch the
  setting on.

```bash
npm run vsix          # writes dist\jawab-<version>.vsix
npm run test:vscode   # runs it in the VS Code on this PC (throwaway profile and data): tree, theme, open and send a request, first lesson step, MCP handshake
npm run test:vscode -- --arabic   # the same in Arabic; combines with --light and --staged
```

The design is in [`AgDR-0004`](docs/agdr/AgDR-0004-vscode-extension.md),
[`AgDR-0005`](docs/agdr/AgDR-0005-vscode-sidebar-theme.md) and
[`AgDR-0006`](docs/agdr/AgDR-0006-vscode-mcp-registration.md).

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
npm test              # unit and integration tests
npm run lint          # ESLint
npm run audit:prod    # npm audit on the dependencies that ship in the app
```

Every pull request runs all three (`ci.yml`, `lint.yml`, `security.yml` in
`.github/workflows/`), and so does every change to `dev` or `main`; the audit
also runs weekly. The badges above show the latest result on `main`.
Work is merged into `dev` and tested there before it goes to `main`, so open
pull requests against `dev`. A pull request into `main` from any other branch
fails its check.
A pull request that changes packaging also builds the installer and
smoke-tests the packaged app.

## Feedback and privacy

Jawab collects no usage data. It contacts only the addresses in the requests
you send, with one exception: the installed desktop app asks GitHub whether a
newer release exists (see [Updates](#updates)). That check sends nothing about
you or your requests (GitHub sees your IP address, as any website does), and **Help > Check for Updates Automatically** switches
it off. The VS Code extension makes no such check. To report a problem or suggest something, use the **Feedback**
button in the top bar, or open an issue at
<https://github.com/amahallawy/jawab/issues/new/choose>. Please leave tokens,
passwords and internal addresses out of what you paste.

## License

[MIT](LICENSE) © 2026 Ahmed Mahallawy.

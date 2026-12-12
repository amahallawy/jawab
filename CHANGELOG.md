# Changelog

All notable changes to Jawab are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.4.1] — 2026-12-13

### Fixed

- A fresh install of the desktop app now goes into
  `%LOCALAPPDATA%\Programs\jawab` instead of `Programs\api-tester`: the
  installer names the folder after the npm package, which is now called
  `jawab`. An update over an existing install stays in its current folder; to
  move it, uninstall Jawab first and install again. Saved data is unaffected
  and stays in `%APPDATA%\api-tester\data`.

## [0.4.0] — 2026-12-12

### Added

- The VS Code extension is ready for the Visual Studio Marketplace: its listing
  has categories, keywords, a banner colour, a screenshot and links for issues.
  The release workflow publishes each release's `.vsix` there with GitHub's
  trusted publishing (no stored token), starting with this version; see
  `docs/marketplace.md`.

## [0.3.1] — 2026-12-11

### Added

- A **Feedback** button in the top bar (desktop app and VS Code tab), **Help >
  Send Feedback** in the desktop app's menu and a **Jawab: Send Feedback**
  command in VS Code. Each opens Jawab's new-issue page on GitHub in your
  browser. Jawab itself sends nothing: there is no telemetry.

### Changed

- The project's source is now public at `github.com/amahallawy/jawab`; the
  README no longer describes it as private.

## [0.3.0] — 2026-12-11

### Added

- VS Code extension: a Jawab icon in the activity bar with a Collections
  view. It lists collections, folders and requests, opens a request in the
  Jawab tab when clicked, and refreshes when the data changes.
- VS Code extension: it can offer Jawab's MCP server to VS Code's chat agent
  without a hand-written MCP config. Off by default; turn on the
  `jawab.mcp.enabled` setting. The allow-list, secret masking and upload
  rules are the same as for any other MCP client, and **Jawab: Open MCP
  Allow-List** opens the file that holds the allow-list.

### Changed

- VS Code extension: the Jawab tab takes its colours and fonts from the
  active VS Code theme, light or dark, instead of always using the app's
  dark colours.
- Jawab is now open source under the MIT licence. The licence text ships in
  the installer and in the extension.
- The extension needs VS Code 1.101 or newer, and its download grew from
  about 125 KB to about 5 MB because it now carries the MCP server.

## [0.2.0] — 2026-12-11

### Added

- VS Code extension (`jawab-<version>.vsix`): the **Jawab: Open** command opens
  the same interface in an editor tab. It uses the same data folder as the
  desktop app, so collections, environments and history are shared, and file
  pickers go through VS Code. It does not register the MCP server yet.

### Changed

- The request validation, data-file rules and file dialogs moved out of the
  desktop app's main process into a shared module that the extension also
  runs. No change in behaviour.
- The MCP server reports the app's version instead of a separate copy of it.
- Small code cleanups from adopting ESLint (regex escapes with no effect,
  unused values). No change in behaviour.

## [0.1.0] — 2026-12-10

First release.

### Added

- Desktop app for sending HTTP and GraphQL requests: headers, query
  parameters, auth (Basic, Bearer, API key, OAuth2) and raw, urlencoded and
  form-data bodies.
- Collections, environments and `{{variable}}` chaining, with response
  extraction into variables, history and cookies.
- cURL import and export, and GraphQL schema fetch.
- MCP server so an AI agent can send requests and manage collections through
  the app's own data, behind a host allow-list and secret masking.
- The Jawab (جواب) name, logo and app icon.
- Windows installer (`Jawab-Setup-0.1.0.exe`): installs per user without
  admin rights, with Start menu and desktop shortcuts and an uninstaller.

### Notes

- The installer is not code-signed, so Windows SmartScreen warns on first run.
- Saved data stays in `%APPDATA%\api-tester\data`, the same folder the app
  used when run from source.

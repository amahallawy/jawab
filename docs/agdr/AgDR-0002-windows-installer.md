# AgDR-0002: Windows installer — electron-builder, NSIS setup `.exe`

**Status**: Proposed · **Date**: 2026-12-10 · **Decided by**: Claude; installer type chosen by the owner · **Issue**: #8

## Context

Jawab has only run from source (`npm start`). The owner asked for a first
release with a Windows installer and chose a setup `.exe` over an MSI. The app
is plain JavaScript with no build step, targets Windows, and ships an MCP
server (`mcp/server.mjs`) that an MCP client starts as its own process. Saved
data lives in `%APPDATA%\api-tester` and must stay there.

## Options

| Option | For | Against |
|---|---|---|
| **electron-builder, NSIS** | One dev dependency, config in `package.json`, per-user install without admin rights, uninstaller and shortcuts included | Large dependency tree at build time |
| Electron Forge, Squirrel.Windows | Official Electron tooling | Adds several packages and a config file; Squirrel installs silently with no wizard and no install path |
| electron-builder, MSI | Suits managed PCs | Machine-wide, usually needs admin rights; the owner chose the setup `.exe` |
| `@electron/packager` + zip | Smallest tooling | No installer, shortcuts or uninstaller |

## Decision

- **electron-builder** (dev dependency) with the **NSIS** target, one-click,
  **per user**. Script: `npm run dist`, output in `dist/`.
- Product name **Jawab**, app id `com.github.amahallawy.jawab`, artifact
  `Jawab-Setup-<version>.exe`. The npm package name stays `api-tester`
  (changed to `jawab` on 2026-12-13, see the amendment below).
- **`userData` is pinned to `%APPDATA%\api-tester`** in `main.js`, so the
  product name cannot move saved data and the MCP server (which computes the
  same path) keeps sharing it.
- **`asar: false`**: the app's files are installed as plain files, so an MCP
  client can start `resources\app\mcp\server.mjs` directly, using `Jawab.exe`
  itself as the Node runtime (`ELECTRON_RUN_AS_NODE=1`). No separate Node
  install is needed.
- **Unsigned** for now. Windows SmartScreen will warn on first run.
- The installer is **built on GitHub Actions** (`.github/workflows/release.yml`,
  `windows-latest`), not locally. The owner's PC has Windows Smart App Control
  enforced, which blocks the unsigned helper that NSIS must run to make the
  uninstaller (`spawn UNKNOWN`, Code Integrity event 3077), and Smart App
  Control is not something to switch off for a build.
- The workflow builds on pull requests that touch packaging (build only, the
  installer is kept as a 14-day artifact) and on a `vX.Y.Z` tag, where a
  second job with `contents: write` publishes the GitHub release with the
  installer and the changelog section as notes. The tag must match
  `package.json`'s version. Actions are pinned to commit SHAs.

## Consequences

- SemVer starts at 0.1.0; `package.json` `version` is the only version source
  and `CHANGELOG.md` (Keep a Changelog) is the changelog.
- `asar: false` means more, smaller files on disk and source that is readable
  in the install folder. Acceptable for a private prototype; revisit with
  `asarUnpack` if install time matters.
- **An unsigned build does not run on a PC with Smart App Control enforced**,
  which includes the owner's: both the setup file and the installed
  `Jawab.exe` are blocked there. On other PCs SmartScreen warns once. Code
  signing (for example Azure Trusted Signing) is the fix and is a separate
  decision; until then the owner's PC runs Jawab from source.
- Packaging pull requests cost Windows runner minutes (counted double on a
  private repo); the path filter keeps that to pull requests that need it.
- No auto-update. A new version is installed by running the new setup file.
  (Superseded on 2026-12-13 by AgDR-0008: the installed app can update itself.)

## Amendment, 2026-12-13: the npm package is named `jawab` (issue #17)

The owner installed 0.4.0 and found the app in
`%LOCALAPPDATA%\Programs\api-tester`. For a one-click, per-user NSIS
installer, electron-builder names the install folder after the npm package
name, not after `productName`; it uses the product name only for the assisted
(wizard) installer or a per-machine install.

| Option | For | Against |
|---|---|---|
| **Rename the package to `jawab`** | Two-line change; the installer type the owner chose stays as it is | The package name no longer matches the repo's working folder |
| Switch to the assisted installer or a per-machine install | Folder follows `productName` | Changes how the app installs (a wizard, or admin rights) for a cosmetic gain |
| Custom NSIS include that overrides the install folder | Package name untouched | A script to maintain against electron-builder's templates |

Decided by the owner: rename the package. Nothing reads the package name at
runtime. Saved data stays in `%APPDATA%\api-tester` (pinned in `main.js` and
`mcp/config.js`) and the MCP server id stays `api-tester`.

An upgrade over an existing install keeps the folder recorded in the registry
(`InstallLocation`), so only a fresh install gets `Programs\jawab`. To move an
existing install, uninstall it first; saved data is not removed by the
uninstaller.

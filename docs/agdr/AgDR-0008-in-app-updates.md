# AgDR-0008: In-app updates for the desktop app

**Status**: Proposed · **Date**: 2026-12-13 · **Decided by**: Claude; unsigned updates and the design approved by the owner · **Issue**: #21

## Context

Upgrading Jawab meant finding the release page, downloading the setup file and
running it (AgDR-0002: "No auto-update"). The owner asked for the desktop app
to notice a newer version and install it from inside the app, and for the
running version to be visible in the interface.

Three facts shape this:

- **The installer is unsigned** (AgDR-0002). An updater cannot check a code
  signature on what it downloads.
- **Jawab promised to contact nothing** except the requests the user sends.
  An update check contacts GitHub.
- **The interface is shared** by the desktop app and the VS Code tab
  (AgDR-0004). VS Code updates its own extensions; only the installed desktop
  app can update itself.

## Options

### How to update

| Option | For | Against |
|---|---|---|
| **`electron-updater`** | Made by the electron-builder project that builds the installer; handles the feed, download, hash check and install; a config change plus one runtime dependency | A new runtime dependency, with its own dependencies, shipped inside the app |
| Our own updater on the GitHub releases API | No dependency | Download, verification and install code to write and maintain; easy to get subtly wrong |
| Notify only, link to the release page | Simplest, nothing runs on its own | The user still downloads the installer by hand, which is what the request is about |

### Unsigned downloads

| Option | For | Against |
|---|---|---|
| **Ship now, verify by hash** | Available at once | Trust rests on the GitHub repository alone: whoever can publish a release there can push code to every install |
| Buy code signing first (for example Azure Trusted Signing) | The update is tied to a certificate, and SmartScreen stops warning | A paid subscription and setup time before anything ships |

## Decision

- **`electron-updater`**, GitHub provider, feed `amahallawy/jawab`. The feed is
  written into the packaged app at build time (`app-update.yml`); nothing at
  run time can point it elsewhere.
- **Unsigned for now** (the owner's choice). `win.verifyUpdateCodeSignature`
  is `false`, stated explicitly so a later electron-builder cannot fail the
  build or reject every update over a missing publisher name. The download is
  checked against the sha512 in the release's `latest.yml`; both come from
  GitHub over HTTPS.
- **Nothing happens without a click.** The app checks once, a few seconds
  after it starts, and on **Help > Check for Updates**. It downloads only
  after **Update** and installs only after **Restart now** (or when the app is
  next closed, once the user has downloaded the update). No pre-releases, no
  downgrades.
- **An off switch**: **Help > Check for Updates Automatically**, on by
  default, kept in `%APPDATA%\api-tester\app-settings.json`. A manual check
  still works when it is off.
- **Who checks**: only the installed Windows app. Running from source, a smoke
  run and the VS Code tab never contact the update feed; they show the version
  and nothing else.
- **Where the code lives**: the state and its rules are in `lib/updates.js`
  (no Electron, tested with a fake updater). The interface reaches it through
  four bridge calls in `lib/host.js` (`appInfo`, `updateCheck`,
  `updateDownload`, `updateInstall`), none of which accepts input: the
  interface cannot name a version, a URL or a file. `main.js` holds the only
  code that touches `electron-updater`.
- **An optional dependency**: `electron-updater` is listed under
  `optionalDependencies`. The installer still packs it; the `.vsix` build
  installs with `--omit=optional`, so the VS Code extension does not carry a
  library it never loads. The runtime audit (`npm run audit:prod`) covers it.
- **Release workflow**: the Installer job checks that `latest.yml`, the
  installer's block map and the packaged `app-update.yml` exist and name the
  version; the release carries `latest.yml` and the block map next to the
  installer.

## Consequences

- **A compromised GitHub account or release can now reach every install**
  that clicks Update. Before, a user chose to download each installer. Code
  signing is the fix and stays a separate decision; when it lands, set
  `verifyUpdateCodeSignature` back to its default and name the publisher.
- The README's privacy sentence changes: the installed app asks GitHub
  whether a newer version exists, and how to switch that off.
- **Releases up to 0.4.1 have no updater**, so the release that ships this is
  installed by hand one last time. The first real update is the release after
  it; until then the path is covered by unit tests with a fake updater, a
  smoke run of the interface, and the workflow's manifest check, not by an
  end-to-end update.
- A release whose `latest.yml` is missing or wrong is invisible to installed
  apps. Deleting or editing a published release's files can strand them.
- An update keeps the install folder the registry records (AgDR-0002
  amendment), and saved data is untouched.
- A PC with Smart App Control enforced blocks the unsigned installer the
  updater runs, as it blocks the setup file itself.

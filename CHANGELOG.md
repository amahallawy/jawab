# Changelog

All notable changes to Jawab are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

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

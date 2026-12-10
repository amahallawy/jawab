# Jawab (جواب)

<img src="assets/brand/jawab-logo.png" alt="Jawab logo" width="360">

Jawab is Arabic for "answer". It is a small Postman-style desktop app for sending HTTP and GraphQL requests, built
with Electron. It ships with an MCP server so AI agents (Claude Code, Claude
Desktop, Cursor, VS Code) can send requests, run saved requests and manage
collections through the same data the app uses.

Status: prototype (v0.1.0), Windows first.

## Features

- Requests with headers, query params, auth (Basic, Bearer, API key, OAuth2) and bodies
- Collections, environments and `{{variable}}` chaining
- Response extraction into variables, history, cookies
- cURL import and export, GraphQL with schema fetch
- MCP server with a host allow-list and secret masking (see [`mcp/README.md`](mcp/README.md))

## Run

```bash
npm ci
npm start        # the desktop app
npm run mcp      # the MCP server (stdio)
```

App data is stored in `%APPDATA%\api-tester\data`.

## Test

```bash
npm test
```

CI runs the same suite on every pull request (`.github/workflows/ci.yml`).

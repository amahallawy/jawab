# AgDR-0006: VS Code extension, step 3 — offering the MCP server to VS Code

**Status**: Proposed · **Date**: 2026-12-11 · **Decided by**: Claude; step agreed with the owner · **Issue**: #20

## Context

Jawab's MCP server (`mcp/server.mjs`) lets an agent send requests and manage
collections behind a host allow-list, secret masking and upload-directory
rules. Until now a user had to register it by hand in each MCP client.
VS Code lets an extension offer MCP servers to its chat agent
(`vscode.lm.registerMcpServerDefinitionProvider`, VS Code 1.101+). The
extension can do that for Jawab.

The agent on the other end may be prompt-injected through response bodies.
That is the threat the server was built for, and it does not change with the
client. What this step can get wrong is around the server: whether it is
offered at all, who can switch it on, which code runs, and what it is given.

## Options

**When the server is offered**

| Option | For | Against |
|---|---|---|
| Always, once the extension is installed | Zero setup | Installing an API tester would silently give a chat agent tools that read collections and can reach local servers |
| **Off until the user turns on a setting** | The user decides, after seeing what it does | One step of setup |
| Ask with a prompt on first activation | Discoverable | A prompt on install is easy to click through; the setting is the same decision made deliberately |

**How the server's code gets into the extension**

| Option | For | Against |
|---|---|---|
| **Ship `mcp/` and `lib/` as they are, plus runtime dependencies installed from the lockfile** | The files that run are the files that are tested; nothing is rewritten | The `.vsix` grows from 125 KB to about 5 MB (3,639 dependency files) |
| Bundle the server into one file (esbuild) | Small | A new build tool; the security-sensitive code that runs is a transformed copy; `createRequire` in `server.mjs` would have to be reworked first |
| Require the user to have the repo and Node | Nothing to ship | Not an extension feature any more |

**What starts it**

| Option | For | Against |
|---|---|---|
| **VS Code's own executable with `ELECTRON_RUN_AS_NODE=1`** | No Node install needed; always present | Runs the server on VS Code's Node version |
| `node` from `PATH` | The user's Node | Fails without Node; runs whatever `node` resolves to |

## Decision

- The extension registers a definition provider (`jawab.mcp`). It returns the
  server **only when `jawab.mcp.enabled` is true**. The setting defaults to
  `false` and has **`application` scope**, so workspace settings (a
  `.vscode/settings.json` in a cloned repo) cannot switch it on.
- Turning it on shows one message that says what the agent can now do and
  offers to open the allow-list. **Jawab: Open MCP Allow-List** opens
  `mcp-config.json`, creating it with the defaults if it is missing.
- The definition is built by `vscode/mcp-definition.js` (no `vscode` import,
  unit-tested): VS Code's executable, `mcp/server.mjs` as the only argument,
  and an environment of `ELECTRON_RUN_AS_NODE=1` plus `APITESTER_DATA_DIR` and
  `APITESTER_MCP_CONFIG` when the extension host has them. No other variable is
  named. If the server file or the MCP SDK is missing, nothing is offered.
- **The server is not changed.** `mcp/guard.js`, `lib/mask.js`,
  `lib/allowlist.js` and `mcp/server.mjs` are untouched. It reads the same
  `mcp-config.json` and the same data folder as when any other client starts
  it, so the allow-list a user has already set applies here too.
- `npm run vsix` stages `mcp/*.js`, `mcp/server.mjs`, `lib/` and a
  `package.json` holding only the name and version, then runs
  `npm ci --omit=dev --ignore-scripts` from the lockfile into
  `app/node_modules`. No bundler.
- The extension declares `extensionKind: ["ui", "workspace"]`, so in a remote
  window (SSH, WSL, container) it runs on the user's own machine and uses
  their own data folder and allow-list.
- Minimum VS Code is 1.101. On an older API the provider is not registered
  and the rest of the extension works.

## Security review

| Question | Answer |
|---|---|
| Can a repository the user opens turn the server on? | No. The setting is `application`-scoped; VS Code ignores it in workspace and folder settings. |
| Is anything offered before the user acts? | No. Default `false`; the provider returns an empty list. Unit-tested for `false`, `undefined`, `null`, `"true"` and `1`. |
| Does the agent get a weaker server than other clients do? | No. Same files, same config file, same data folder. No flag, variable or argument relaxes a rule. |
| Does the definition leak the environment? | It names three variables. A test passes a token, `PATH`, `NODE_OPTIONS` and the server's test-delay variable and checks none of them is in the definition. VS Code itself decides what else a spawned server inherits. |
| What can the agent reach by default? | `localhost`, `127.0.0.1`, `::1`, as documented in `mcp/README.md`. In VS Code that often means the user's own dev servers. The enable message and the setting's description both point at the allow-list for that reason. |
| New code that runs with the user's rights? | The 91 runtime packages of the MCP SDK and zod, from the lockfile, installed without scripts. `npm audit --omit=dev` is clean today and runs weekly in CI. |
| Test hooks? | `activate()` returns `__test.mcpSpec`, which returns the same definition VS Code gets. It exposes file paths, no data. |

## Consequences

- A user who never touches the setting gets no change in behaviour, apart
  from a larger download.
- Whether VS Code's chat agent then lists and calls the tools was not tested:
  that needs a chat model signed in. What is tested is the definition and a
  real MCP handshake (initialize, tools/list) with the packaged server
  started the way the definition says.
- VS Code asks the user before an agent runs a tool, by its own rules. Jawab
  does not add or remove any of that.
- The server runs on VS Code's bundled Node version. `npm run test:vscode`
  exercises that on every run; CI does not.
- If the dependency tree grows, so does the `.vsix`. Bundling can be
  revisited as its own decision.

/* global module, require -- loaded with require() by extension.js and by the tests */
/*
 * What the extension tells VS Code about Jawab's MCP server (AgDR-0006). No vscode module here, so it runs under plain
 * Node in the tests. The server itself is mcp/server.mjs, unchanged: the same allow-list, masking and upload rules, and
 * the same mcp-config.json, whichever client starts it.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

/** Environment variables handed on to the server when the extension host has them. Nothing else is passed. */
const PASS_THROUGH = ['APITESTER_DATA_DIR', 'APITESTER_MCP_CONFIG'];

/**
 * @param {object} o
 * @param {boolean} o.enabled   the jawab.mcp.enabled setting (off unless the user turned it on)
 * @param {string} o.execPath   VS Code's own executable; with ELECTRON_RUN_AS_NODE it runs as Node, so no Node install is needed
 * @param {string} o.root       the folder holding mcp/, lib/ and node_modules/
 * @param {object} [o.env]      the extension host's environment
 * @returns {{label: string, command: string, args: string[], env: object, version: string}|null}  null when the server is not offered
 */
function mcpServerSpec(o) {
  if (o.enabled !== true) return null;
  const serverPath = path.join(o.root, 'mcp', 'server.mjs');
  // Offer the server only when everything it needs is there; a definition that cannot start would fail later, inside a chat.
  if (!fs.existsSync(serverPath) || !fs.existsSync(path.join(o.root, 'node_modules', '@modelcontextprotocol', 'sdk'))) return null;
  let version = '0.0.0';
  try { version = String(JSON.parse(fs.readFileSync(path.join(o.root, 'package.json'), 'utf8')).version || version); } catch { /* keep the fallback */ }
  const env = { ELECTRON_RUN_AS_NODE: '1' };
  for (const name of PASS_THROUGH) {
    const v = o.env && o.env[name];
    if (typeof v === 'string' && v) env[name] = v;
  }
  return { label: 'Jawab', command: o.execPath, args: [serverPath], env, version };
}

module.exports = { mcpServerSpec, PASS_THROUGH };

'use strict';
// vscode/mcp-definition.js: what the extension tells VS Code about Jawab's MCP server.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { mcpServerSpec, PASS_THROUGH } = require('../vscode/mcp-definition');

const root = path.join(__dirname, '..');
const version = require('../package.json').version;

test('the server is not offered unless the setting is exactly true', () => {
  for (const enabled of [false, undefined, null, 'true', 1]) {
    assert.strictEqual(mcpServerSpec({ enabled, execPath: 'C:\\Code.exe', root, env: {} }), null, String(enabled));
  }
});

test('when on: VS Code\'s own executable runs mcp/server.mjs as Node, with the app\'s version', () => {
  const spec = mcpServerSpec({ enabled: true, execPath: 'C:\\Code.exe', root, env: {} });
  assert.deepStrictEqual(spec, { label: 'Jawab', command: 'C:\\Code.exe', args: [path.join(root, 'mcp', 'server.mjs')], env: { ELECTRON_RUN_AS_NODE: '1' }, version });
});

test('only the data-folder and config-path variables are handed on, never the rest of the environment', () => {
  const env = { APITESTER_DATA_DIR: 'D:\\data', APITESTER_MCP_CONFIG: 'D:\\cfg.json', GITHUB_TOKEN: 'secret', PATH: 'x', APITESTER_MCP_TEST_DELAY_MS: '5', NODE_OPTIONS: '--require evil.js' };
  const spec = mcpServerSpec({ enabled: true, execPath: 'code', root, env });
  assert.deepStrictEqual(spec.env, { ELECTRON_RUN_AS_NODE: '1', APITESTER_DATA_DIR: 'D:\\data', APITESTER_MCP_CONFIG: 'D:\\cfg.json' });
  assert.deepStrictEqual(PASS_THROUGH, ['APITESTER_DATA_DIR', 'APITESTER_MCP_CONFIG']);
  assert.deepStrictEqual(mcpServerSpec({ enabled: true, execPath: 'code', root, env: { APITESTER_DATA_DIR: '' } }).env, { ELECTRON_RUN_AS_NODE: '1' });
});

test('an install without the server files or its dependencies offers nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jawab-mcpdef-'));
  assert.strictEqual(mcpServerSpec({ enabled: true, execPath: 'code', root: dir, env: {} }), null);
  fs.mkdirSync(path.join(dir, 'mcp')); fs.writeFileSync(path.join(dir, 'mcp', 'server.mjs'), '');
  assert.strictEqual(mcpServerSpec({ enabled: true, execPath: 'code', root: dir, env: {} }), null, 'server file but no SDK');
  fs.mkdirSync(path.join(dir, 'node_modules', '@modelcontextprotocol', 'sdk'), { recursive: true });
  assert.strictEqual(mcpServerSpec({ enabled: true, execPath: 'code', root: dir, env: {} }).version, '0.0.0', 'no package.json: falls back');
});

// ESLint flat config (AgDR-0003). Correctness rules only: no formatting rules, the code keeps its own style.
import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['node_modules/**', 'dist/**', 'docs/**', 'assets/**', '.claude/**'] },

  js.configs.recommended,

  // Node side: the Electron main process, the preload script, the MCP server and the tests.
  {
    files: ['main.js', 'preload.js', 'mcp/**/*.js', 'test/**/*.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs', globals: { ...globals.node } },
  },
  {
    files: ['**/*.mjs'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.node } },
  },

  // lib/ is shared: each file is loaded by Node (require) and by index.html (a <script> that adds globals).
  {
    files: ['lib/**/*.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs', globals: { ...globals.node, ...globals.browser } },
  },

  // ui/ files are plain <script> tags that share one global scope, in the order index.html lists them.
  // ESLint checks one file at a time, so it cannot see a name another file defines or uses.
  {
    files: ['ui/**/*.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'script', globals: { ...globals.browser } },
    rules: {
      'no-undef': 'off',
      'no-unused-vars': ['error', { vars: 'local', args: 'none', caughtErrors: 'none' }],
    },
  },

  // main.js also holds the smoke-test functions that are sent to the window as text and run there,
  // so they use the window's globals.
  {
    files: ['main.js'],
    languageOptions: { globals: { ...globals.browser, App: 'readonly', Editor: 'readonly' } },
  },

  {
    files: ['main.js', 'preload.js', 'lib/**/*.js', 'mcp/**/*.{js,mjs}', 'test/**/*.js'],
    rules: {
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
    },
  },
];

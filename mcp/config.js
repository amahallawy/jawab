'use strict';
/* MCP server configuration + paths. The config file is only ever read here (and created once with defaults when missing). */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const A = require('../lib/allowlist');
const { stripBom } = require('../lib/store');

/** A config file that cannot be used. The message is safe to show an agent (shown path, no file content); `detail` (parser text, may quote the file) is for stderr only. */
class ConfigError extends Error {
  constructor(message, detail) { super(message); this.name = 'ConfigError'; this.detail = detail; }
}

const DEFAULT_CONFIG = Object.freeze({
  allowedHosts: ['localhost', '127.0.0.1', '::1'],
  allowFileUploadDirs: [],
  maxResponseChars: 100000,
  maxResponseBytes: 10 * 1024 * 1024,
  timeoutMs: 30000,
});
const LIMITS = Object.freeze({ maxResponseChars: 1000000, maxResponseBytes: 100 * 1024 * 1024 });

function appRoot(env) {
  const appData = env.APPDATA || (process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support') : path.join(os.homedir(), '.config'));
  return path.join(appData, 'api-tester');
}

/** {dataDir, configPath} from APITESTER_DATA_DIR / APITESTER_MCP_CONFIG or the app's default locations. */
function resolvePaths(env = process.env) {
  return {
    dataDir: env.APITESTER_DATA_DIR ? path.resolve(env.APITESTER_DATA_DIR) : path.join(appRoot(env), 'data'),
    configPath: env.APITESTER_MCP_CONFIG ? path.resolve(env.APITESTER_MCP_CONFIG) : path.join(appRoot(env), 'mcp-config.json'),
  };
}

function strList(v, name, file) {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) throw new ConfigError(`Invalid ${file}: "${name}" must be an array of strings`);
  return v.map((s) => s.trim()).filter(Boolean);
}
function intIn(v, name, file, min, max, def) {
  if (v === undefined) return def;
  if (!Number.isFinite(v) || Math.floor(v) !== v || v < min || v > max) throw new ConfigError(`Invalid ${file}: "${name}" must be an integer between ${min} and ${max}`);
  return v;
}

/** The config path as shown to an agent: the default location is written with %APPDATA% so the user profile name is not revealed. */
function displayConfigPath(configPath, env = process.env) {
  const def = path.join(appRoot(env), 'mcp-config.json');
  return path.resolve(configPath) === path.resolve(def) ? '%APPDATA%\\api-tester\\mcp-config.json' : configPath;
}

/** Read (and create with defaults when missing) the config. Throws a clear Error when the file is unusable: fail closed. onWarn(msg) for ignored entries. */
function loadConfig(configPath, onWarn) {
  const shown = displayConfigPath(configPath); // errors name the config the way an agent is told about it, never the user profile path
  if (!fs.existsSync(configPath)) {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    try { fs.writeFileSync(configPath, JSON.stringify(DEFAULT_CONFIG, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  let raw;
  try { raw = JSON.parse(stripBom(fs.readFileSync(configPath, 'utf8'))); } catch (e) {
    throw new ConfigError(`Cannot use the MCP config ${shown}: the file cannot be read or is not valid JSON. Fix it (the details are in the MCP server log).`, e.message); // the parser's message can quote file content
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ConfigError(`Invalid ${shown}: must be a JSON object`);
  const allowedHosts = strList(raw.allowedHosts, 'allowedHosts', shown) || [];
  if (onWarn) allowedHosts.forEach((h) => { const p = A.wildcardProblem(h); if (p) onWarn(p); });
  return {
    allowedHosts,
    allowFileUploadDirs: strList(raw.allowFileUploadDirs, 'allowFileUploadDirs', shown) || [],
    maxResponseChars: intIn(raw.maxResponseChars, 'maxResponseChars', shown, 100, LIMITS.maxResponseChars, DEFAULT_CONFIG.maxResponseChars),
    maxResponseBytes: intIn(raw.maxResponseBytes, 'maxResponseBytes', shown, 1024, LIMITS.maxResponseBytes, DEFAULT_CONFIG.maxResponseBytes),
    timeoutMs: intIn(raw.timeoutMs, 'timeoutMs', shown, 100, 600000, DEFAULT_CONFIG.timeoutMs),
  };
}

module.exports = { ConfigError, DEFAULT_CONFIG, LIMITS, resolvePaths, loadConfig, displayConfigPath };

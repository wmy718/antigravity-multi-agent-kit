'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');

const DEFAULTS = { codex: { model: 'gpt-6.3-astra', reasoningEffort: 'low' }, deepseek: { model: 'deepseek-flash', effort: 'high' } };
const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/.test(value);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
function readJson(file, fallback = {}) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function paths(options = {}) {
  const home = options.homeDir || os.homedir();
  const env = options.env || process.env;
  return {
    config: options.configPath || path.join((options.platform || process.platform) === 'win32' && env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'AntigravityExecutor') : path.join(home, '.antigravity-executor'), 'config.json'),
    models: path.join(home, '.codex', 'models_cache.json'), sessions: path.join(home, '.codex', 'sessions'),
    toml: path.join(home, '.codex', 'config.toml'), claude: path.join(home, '.claude', 'settings.json'), env
  };
}
function normalizeConfig(raw = {}) {
  const result = {};
  for (const engine of ['codex', 'deepseek']) {
    result[engine] = {};
    for (const [key, value] of Object.entries(DEFAULTS[engine])) result[engine][key] = identifier(raw?.[engine]?.[key]) ? raw[engine][key] : value;
  }
  result.updatedAt = typeof raw?.updatedAt === 'string' && Number.isFinite(Date.parse(raw.updatedAt)) ? raw.updatedAt : null;
  return result;
}
function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.external-engines-' + process.pid + '.tmp';
  try {
    fs.writeFileSync(temp, text, { mode: 0o600 });
    fs.renameSync(temp, file);
  } finally { try { fs.unlinkSync(temp); } catch {} }
}
function levels(raw, fallback) {
  const values = Array.isArray(raw) ? raw.map(x => typeof x === 'string' ? x : x?.effort).filter(identifier) : [];
  return values.length ? [...new Set(values)] : fallback;
}
function readCodexModelsCache(filePath) {
  const raw = readJson(filePath);
  return (Array.isArray(raw?.models) ? raw.models : []).filter(m => m?.visibility === 'list' && identifier(m.slug))
    .sort((a, b) => (Number(a.priority) || 0) - (Number(b.priority) || 0))
    .map(m => ({ slug: m.slug, display_name: typeof m.display_name === 'string' ? m.display_name.slice(0, 160) : m.slug,
      supported_reasoning_levels: levels(m.supported_reasoning_levels, ['low', 'medium', 'high', 'xhigh']) }));
}
function normalizeRateWindow(raw, now = Date.now()) {
  if (!object(raw) || typeof raw.used_percent !== 'number' || !Number.isFinite(raw.used_percent)) return null;
  const resetsAt = typeof raw.resets_at === 'number' && Number.isFinite(raw.resets_at) ? raw.resets_at * 1000 : null;
  const reset = resetsAt !== null && resetsAt <= now;
  return { remainingPercent: reset ? 100 : Math.max(0, Math.round(100 - raw.used_percent)), resetsAt, reset };
}
async function readLatestCodexRateLimits(sessionsDir) {
  const files = [];
  const deadline = Date.now() + 5000;
  async function walk(dir) {
    if (Date.now() > deadline || files.length > 20000) return;
    try {
      for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) await walk(file);
        else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
          try { files.push({ file, mtime: (await fs.promises.stat(file)).mtimeMs }); } catch {}
        }
      }
    } catch {}
  }
  await walk(sessionsDir);
  files.sort((a, b) => b.mtime - a.mtime);
  for (const { file } of files) {
    if (Date.now() > deadline) break;
    let last = null, pending = '', oversized = false;
    const stream = fs.createReadStream(file, { encoding: 'utf8' });
    const timer = setTimeout(() => stream.destroy(), Math.max(1, deadline - Date.now()));
    const parse = line => {
      if (!line.includes('rate_limits')) return;
      try { const raw = JSON.parse(line)?.payload?.rate_limits; if (object(raw)) last = raw; } catch {}
    };
    try {
      for await (const chunk of stream) {
        pending += chunk;
        let end;
        while ((end = pending.indexOf('\n')) !== -1) {
          if (!oversized) parse(pending.slice(0, end));
          pending = pending.slice(end + 1); oversized = false;
        }
        if (pending.length > 1024 * 1024) { pending = ''; oversized = true; }
      }
      if (!oversized) parse(pending);
    } catch {} finally { clearTimeout(timer); stream.destroy(); }
    if (last) return { primary: normalizeRateWindow(last.primary), secondary: normalizeRateWindow(last.secondary) };
  }
  return { primary: null, secondary: null };
}
function requestJson(route, token) {
  return new Promise(resolve => {
    let req, timer, done = false;
    const finish = value => { if (done) return; done = true; clearTimeout(timer); resolve(value); };
    try {
      timer = setTimeout(() => { finish(null); req?.destroy(); }, 6000);
      req = https.get({ hostname: 'api.deepseek.com', path: route, headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' } }, res => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { body += chunk; if (body.length > 1024 * 1024) { finish(null); req.destroy(); } });
        res.on('error', () => finish(null));
        res.on('end', () => { try { finish(res.statusCode === 200 ? JSON.parse(body) : null); } catch { finish(null); } });
      });
      req.on('error', () => finish(null));
    } catch { finish(null); }
  });
}
async function fetchDeepSeekBalanceAndModels(token) {
  if (typeof token !== 'string' || !token.trim()) return { models: [], balances: [], is_available: null, status: 'missing-token' };
  const [models, balance] = await Promise.all([requestJson('/models', token), requestJson('/user/balance', token)]);
  return {
    models: (Array.isArray(models?.data) ? models.data : []).filter(m => identifier(m?.id)).map(m => ({ slug: m.id,
      display_name: [m.display_name, m.name, m.id].find(value => typeof value === 'string' && value.trim()).trim().slice(0, 160),
      supported_reasoning_levels: levels(m.effort?.supported_levels, ['low', 'high', 'max']) })),
    balances: (Array.isArray(balance?.balance_infos) ? balance.balance_infos : []).filter(b => /^[A-Z]{3}$/.test(b?.currency) && /^\d+(\.\d+)?$/.test(String(b?.total_balance))).map(b => ({ currency: b.currency, total_balance: String(b.total_balance) })),
    is_available: typeof balance?.is_available === 'boolean' ? balance.is_available : null,
    status: models && balance ? 'ok' : 'unavailable'
  };
}

// Track TOML strings and brackets so table-looking lines inside notify arrays or
// multiline strings never become section boundaries or editable keys.
function rewriteCodexToml(source, model, effort) {
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const lines = source.split(/\r?\n/), found = new Set();
  const values = { model, model_reasoning_effort: effort };
  let quote = '', depth = 0, table = false;
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    if (!quote && depth === 0) {
      if (/^\s*\[/.test(line)) table = true;
      const match = !table && /^(\s*)(model|model_reasoning_effort|"model"|"model_reasoning_effort"|'model'|'model_reasoning_effort')\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*')(\s*(?:#.*)?)$/.exec(line);
      if (match) {
        const key = match[2].replace(/["']/g, '');
        if (found.has(key)) throw new Error('invalid-toml');
        found.add(key); lines[n] = match[1] + key + ' = ' + JSON.stringify(values[key]) + match[4];
      } else if (!table && /^\s*["']?(model|model_reasoning_effort)["']?\s*=/.test(line)) throw new Error('unsupported-toml-value');
    }
    for (let i = 0; i < line.length; i++) {
      if (quote) {
        if (quote[0] === '"' && line[i] === '\\') { i++; continue; }
        if (line.slice(i, i + quote.length) === quote) { i += quote.length - 1; quote = ''; }
      } else {
        if (line[i] === '#') break;
        if (line[i] === '"' || line[i] === "'") { quote = line.slice(i, i + 3) === line[i].repeat(3) ? line[i].repeat(3) : line[i]; i += quote.length - 1; }
        else if ('[{'.includes(line[i])) depth++;
        else if (']}'.includes(line[i])) depth--;
      }
    }
  }
  if (quote || depth !== 0) throw new Error('invalid-toml');
  const prefix = Object.keys(values).filter(key => !found.has(key)).map(key => key + ' = ' + JSON.stringify(values[key]));
  return (prefix.length ? prefix.join(newline) + newline : '') + lines.join(newline);
}
function readOrEmpty(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return ''; throw error; }
}
function syncCodexConfigToml(filePath, model, effort) {
  try {
    if (!identifier(model) || !identifier(effort)) return { ok: false };
    atomicWrite(filePath, rewriteCodexToml(readOrEmpty(filePath), model, effort));
    return { ok: true };
  } catch { return { ok: false, error: 'codex-sync-failed' }; }
}
function syncClaudeSettingsModel(filePath, model) {
  try {
    if (!identifier(model)) return { ok: false };
    const raw = readOrEmpty(filePath), settings = raw ? JSON.parse(raw) : {};
    if (!object(settings)) return { ok: false, error: 'claude-sync-failed' };
    settings.model = model;
    if (object(settings.env)) settings.env.ANTHROPIC_MODEL = model;
    atomicWrite(filePath, JSON.stringify(settings, null, 2) + '\n');
    return { ok: true };
  } catch { return { ok: false, error: 'claude-sync-failed' }; }
}
async function getExternalEnginesState(options = {}) {
  const p = paths(options), config = normalizeConfig(readJson(p.config));
  const token = p.env.ANTHROPIC_AUTH_TOKEN || readJson(p.claude)?.env?.ANTHROPIC_AUTH_TOKEN;
  const [rateLimits, deepseek] = await Promise.all([readLatestCodexRateLimits(p.sessions), (options.fetchDeepSeek || fetchDeepSeekBalanceAndModels)(token).catch(() => ({ models: [], balances: [], status: 'unavailable' }))]);
  const codexModels = readCodexModelsCache(p.models);
  if (!codexModels.some(m => m.slug === config.codex.model)) codexModels.push({ slug: config.codex.model, display_name: config.codex.model, supported_reasoning_levels: ['low', 'medium', 'high', 'xhigh'] });
  if (!deepseek.models.length) deepseek.models = ['deepseek-flash', 'deepseek-v4-pro'].map(slug => ({ slug, display_name: slug, supported_reasoning_levels: ['low', 'high', 'max'] }));
  if (!deepseek.models.some(m => m.slug === config.deepseek.model)) deepseek.models.push({ slug: config.deepseek.model, display_name: config.deepseek.model, supported_reasoning_levels: ['low', 'high', 'max'] });
  return { ok: true, config, codex: { models: codexModels, rateLimits }, deepseek };
}
function updateExternalEnginesConfig(patch, options = {}) {
  try {
    if (!object(patch) || Object.keys(patch).some(k => !['codex', 'deepseek'].includes(k))) return { ok: false, error: 'invalid-patch' };
    const p = paths(options), raw = readOrEmpty(p.config), config = normalizeConfig(raw ? JSON.parse(raw) : {});
    for (const engine of Object.keys(patch)) {
      if (!object(patch[engine])) return { ok: false, error: 'invalid-patch' };
      for (const [key, value] of Object.entries(patch[engine])) {
        if (!Object.hasOwn(DEFAULTS[engine], key) || !identifier(value)) return { ok: false, error: 'invalid-patch' };
        config[engine][key] = value;
      }
    }
    config.updatedAt = new Date().toISOString();
    atomicWrite(p.config, JSON.stringify(config, null, 2) + '\n');
    const errors = [];
    if (patch.codex && !syncCodexConfigToml(p.toml, config.codex.model, config.codex.reasoningEffort).ok) errors.push('codex-sync-failed');
    if (patch.deepseek?.model && !syncClaudeSettingsModel(p.claude, config.deepseek.model).ok) errors.push('claude-sync-failed');
    return { ok: errors.length === 0, saved: true, config, errors };
  } catch { return { ok: false, error: 'config-save-failed' }; }
}
module.exports = { getExternalEnginesState, updateExternalEnginesConfig, readCodexModelsCache, readLatestCodexRateLimits, fetchDeepSeekBalanceAndModels, syncCodexConfigToml, syncClaudeSettingsModel, normalizeRateWindow, rewriteCodexToml };

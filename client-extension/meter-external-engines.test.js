'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const engines = require('./meter-external-engines');
function fixture(t) {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'external-engines-'));
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true, maxRetries: 5 }));
  return { homeDir, platform: 'linux', env: {}, fetchDeepSeek: async () => ({ models: [], balances: [], status: 'missing-token' }) };
}
function write(file, text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
test('model cache filters visibility, sorts priority, normalizes efforts and tolerates corruption', t => {
  const { homeDir } = fixture(t), file = path.join(homeDir, 'models.json');
  write(file, JSON.stringify({ models: [
    { slug: 'hidden', visibility: 'hide', priority: 0 },
    { slug: 'later', display_name: 'Later', visibility: 'list', priority: 5 },
    { slug: 'first', visibility: 'list', priority: 1, supported_reasoning_levels: [{ effort: 'low' }, { effort: 'max' }] }
  ] }));
  const models = engines.readCodexModelsCache(file);
  assert.deepEqual(models.map(m => m.slug), ['first', 'later']);
  assert.deepEqual(models[0].supported_reasoning_levels, ['low', 'max']);
  assert.deepEqual(models[1].supported_reasoning_levels, ['low', 'medium', 'high', 'xhigh']);
  write(file, '{bad'); assert.deepEqual(engines.readCodexModelsCache(file), []);
});
test('latest modified session uses last rate_limits record and resets expired windows', async t => {
  const { homeDir } = fixture(t), sessions = path.join(homeDir, 'sessions');
  const record = used => JSON.stringify({ payload: { rate_limits: { primary: { used_percent: used, resets_at: Date.now() / 1000 + 3600 }, secondary: { used_percent: 95, resets_at: 1 } } } });
  const old = path.join(sessions, 'old.jsonl'), recent = path.join(sessions, 'nested', 'recent.jsonl');
  write(old, record(99)); fs.utimesSync(old, new Date(1000), new Date(1000));
  write(recent, record(70) + '\ninvalid\n' + record(63) + '\n{"payload":{}}');
  const result = await engines.readLatestCodexRateLimits(sessions);
  assert.equal(result.primary.remainingPercent, 37); assert.equal(result.secondary.remainingPercent, 100); assert.equal(result.secondary.reset, true);
  assert.equal(engines.normalizeRateWindow({ used_percent: 150 }).remainingPercent, 0);
  assert.deepEqual(await engines.readLatestCodexRateLimits(path.join(homeDir, 'missing')), { primary: null, secondary: null });
});
test('TOML edits only root keys preserving comments, multiline notify and project sections', t => {
  const { homeDir } = fixture(t), file = path.join(homeDir, 'config.toml');
  const tail = '[projects."C:/work"]\r\nmodel = "project-only"\r\ntrust_level = "trusted"\r\n';
  const notify = 'notify = [\r\n "node",\r\n "notify.js"\r\n]\r\n';
  write(file, 'model = "old" # keep\r\n' + notify + tail);
  assert.equal(engines.syncCodexConfigToml(file, 'gpt-6.3-astra', 'low').ok, true);
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.includes('model = "gpt-6.3-astra" # keep')); assert.ok(text.includes(notify)); assert.ok(text.endsWith(tail));
  assert.ok(text.startsWith('model_reasoning_effort = "low"\r\n'));
  const multiline = 'notice = """\n[pretend]\nmodel = "untouched"\n"""\n';
  assert.ok(engines.rewriteCodexToml(multiline, 'new', 'high').endsWith(multiline));
  write(file, 'model = """\nold\n"""');
  assert.equal(engines.syncCodexConfigToml(file, 'new', 'low').ok, false);
  assert.equal(fs.readFileSync(file, 'utf8'), 'model = """\nold\n"""');
});
test('Claude settings preserve unrelated data, avoid creating env, and reject invalid files', t => {
  const { homeDir } = fixture(t), file = path.join(homeDir, 'settings.json');
  const original = { model: 'old', env: { ANTHROPIC_MODEL: 'old', KEEP: 'unchanged' }, permissions: { allow: ['Read'] } };
  write(file, JSON.stringify(original));
  assert.equal(engines.syncClaudeSettingsModel(file, 'deepseek-v4-pro').ok, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), { ...original, model: 'deepseek-v4-pro', env: { ...original.env, ANTHROPIC_MODEL: 'deepseek-v4-pro' } });
  write(file, '{}'); engines.syncClaudeSettingsModel(file, 'deepseek-flash'); assert.equal('env' in JSON.parse(fs.readFileSync(file)), false);
  write(file, '{bad'); assert.equal(engines.syncClaudeSettingsModel(file, 'new').ok, false); assert.equal(fs.readFileSync(file, 'utf8'), '{bad');
});
test('defaults, isolated persistence, reload and terminal synchronization', async t => {
  const options = fixture(t);
  let state = await engines.getExternalEnginesState(options);
  assert.deepEqual(state.config.codex, { model: 'gpt-6.3-astra', reasoningEffort: 'low' });
  assert.deepEqual(state.deepseek.models.map(m => m.slug), ['deepseek-flash', 'deepseek-v4-pro']);
  const result = engines.updateExternalEnginesConfig({ codex: { model: 'gpt-custom', reasoningEffort: 'high' }, deepseek: { model: 'deepseek-custom', effort: 'max' } }, options);
  assert.equal(result.ok, true);
  state = await engines.getExternalEnginesState(options);
  assert.equal(state.config.codex.model, 'gpt-custom'); assert.equal(state.config.deepseek.effort, 'max');
  assert.ok(state.deepseek.models.some(m => m.slug === 'deepseek-custom'));
  assert.match(fs.readFileSync(path.join(options.homeDir, '.codex/config.toml'), 'utf8'), /model = "gpt-custom"/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(options.homeDir, '.claude/settings.json'))).model, 'deepseek-custom');
  assert.equal(engines.updateExternalEnginesConfig({ codex: { model: 'bad\nvalue' } }, options).ok, false);
  const file = path.join(options.homeDir, '.antigravity-executor/config.json');
  write(file, '{broken'); assert.equal(engines.updateExternalEnginesConfig({ codex: { model: 'new' } }, options).ok, false); assert.equal(fs.readFileSync(file, 'utf8'), '{broken');
});
test('partial sync failure is explicit and does not overwrite malformed terminal files', t => {
  const options = fixture(t), file = path.join(options.homeDir, '.claude/settings.json');
  write(file, '{bad');
  const result = engines.updateExternalEnginesConfig({ deepseek: { model: 'deepseek-flash' } }, options);
  assert.equal(result.ok, false); assert.equal(result.saved, true); assert.deepEqual(result.errors, ['claude-sync-failed']);
  assert.equal(fs.readFileSync(file, 'utf8'), '{bad');
});
test('Windows state uses LOCALAPPDATA and rejects unexpected patch keys', t => {
  const options = fixture(t);
  options.platform = 'win32'; options.env.LOCALAPPDATA = path.join(options.homeDir, 'Local');
  assert.equal(engines.updateExternalEnginesConfig({ deepseek: { effort: 'low' } }, options).ok, true);
  assert.ok(fs.existsSync(path.join(options.env.LOCALAPPDATA, 'AntigravityExecutor/config.json')));
  assert.equal(engines.updateExternalEnginesConfig({ codex: { constructor: 'invalid' } }, options).ok, false);
});
test('both HTTPS requests enforce the six-second deadline and destroy stalled requests', async () => {
  const module = { exports: {} }, delays = [];
  let destroyed = 0;
  vm.runInNewContext(fs.readFileSync(require.resolve('./meter-external-engines'), 'utf8'), {
    require: name => name === 'https' ? { get() { const req = new EventEmitter(); req.destroy = () => { destroyed++; }; return req; } } : require(name),
    module, process, clearTimeout, setTimeout: (callback, ms) => { delays.push(ms); return setTimeout(callback, 1); }
  });
  const result = await module.exports.fetchDeepSeekBalanceAndModels('test-placeholder');
  assert.deepEqual(delays, [6000, 6000]); assert.equal(destroyed, 2); assert.equal(result.status, 'unavailable');
});
test('DeepSeek uses fixed read-only endpoints, sanitizes responses and handles request failure', async () => {
  const calls = [], module = { exports: {} };
  const fakeHttps = { get(options, callback) {
    calls.push({ hostname: options.hostname, path: options.path });
    const req = new EventEmitter(); req.destroy = () => {};
    queueMicrotask(() => {
      const res = new EventEmitter(); res.statusCode = 200; res.setEncoding = () => {};
      callback(res);
      res.emit('data', JSON.stringify(options.path === '/models' ? { data: [
        { id: 'deepseek-new', name: ' DeepSeek-V4.1-Flash ', effort: { supported_levels: ['low', 'max'] }, ignored: 'private' },
        { id: 'deepseek-empty', name: '' },
        { id: 'deepseek-pro', display_name: '  ', name: 'DeepSeek-V4-Pro' },
        { id: 'deepseek-custom', display_name: ' ' + 'x'.repeat(161), name: 'Other' }
      ] } : { is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '8.80', ignored: 'private' }] })); res.emit('end');
    }); return req;
  } };
  vm.runInNewContext(fs.readFileSync(require.resolve('./meter-external-engines'), 'utf8'), { require: name => name === 'https' ? fakeHttps : require(name), module, process, setTimeout, clearTimeout });
  const result = await module.exports.fetchDeepSeekBalanceAndModels('test-placeholder');
  assert.deepEqual(calls, [{ hostname: 'api.deepseek.com', path: '/models' }, { hostname: 'api.deepseek.com', path: '/user/balance' }]);
  assert.equal(result.balances[0].total_balance, '8.80'); assert.equal(result.models[0].supported_reasoning_levels.join(','), 'low,max'); assert.equal(JSON.stringify(result).includes('private'), false);
  assert.deepEqual(Array.from(result.models, m => m.display_name),
    ['DeepSeek-V4.1-Flash', 'deepseek-empty', 'DeepSeek-V4-Pro', 'x'.repeat(160)]);
  fakeHttps.get = () => { throw new Error('not returned'); };
  assert.equal((await module.exports.fetchDeepSeekBalanceAndModels('test-placeholder')).status, 'unavailable');
  assert.equal((await engines.fetchDeepSeekBalanceAndModels('')).status, 'missing-token');
});
test('IPC, preload, renderer and packaging wiring include external engines', () => {
  const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
  assert.match(read('meter-main.js'), /ipcMain.handle\('context-meter:external-engines-update'/);
  assert.match(require('./modular-installer').generateMeterPreloadCode(), /getExternalEnginesState/);
  for (const file of ['install.js', 'scripts/package-release.js', 'meter-collector.js']) assert.ok(read(file).includes("'meter-external-engines.js'"));
  assert.match(read('install.js'), /const bundle = \['meter-core.js', 'meter-renderer.js'\]/);
  assert.match(read('meter-renderer.js'), /function initExternalEnginesBar/);
});
test('live runtime copies both external engine code and the built renderer', t => {
  const { syncLiveRuntimeBundle } = require('./meter-collector');
  const dir = syncLiveRuntimeBundle(__dirname, { stateDir: fixture(t).homeDir });
  assert.ok(dir);
  for (const file of ['meter-external-engines.js', 'meter-renderer.js']) {
    assert.ok(fs.readFileSync(path.join(dir, file)).equals(fs.readFileSync(path.join(__dirname, file))));
  }
});
test('isolated browser: delayed mount, model/effort save, Escape and disposal', { timeout: 30000 }, async t => {
  const session = await launchExternalEnginesBrowser(t);
  t.after(() => session.close());
  const css = fs.readFileSync(path.join(__dirname, 'src/renderer/styles.css'), 'utf8').split('/* EXTERNAL_ENGINES_START */')[1].split('/* EXTERNAL_ENGINES_END */')[0];
  const source = fs.readFileSync(path.join(__dirname, 'src/renderer/external-engines-bar.js'), 'utf8')
    .replace("/* @INSERT_EXTERNAL_ENGINES_STYLES */ ''", () => JSON.stringify(css));
  const state = await engines.getExternalEnginesState(fixture(t));
  state.deepseek.models.find(m => m.slug === state.config.deepseek.model).display_name = 'DeepSeek-V4.1-Flash';
  state.codex.models.push({ slug: 'gpt-test', display_name: 'Test', supported_reasoning_levels: ['high', 'max'] });
  try { assert.equal(await session.cdp.evaluate('1 + 1'), 2); }
  catch { t.skip('Chromium CDP does not respond even to a constant expression in this environment'); return; }
  await new Promise(resolve => setTimeout(resolve, 300));
  const result = await session.cdp.evaluate(`(async () => {
    const activeDisposers = new Set();
    const state = ${JSON.stringify(state)};
    state.deepseek.balances = [{ currency: "CNY", total_balance: "8.80" }];
    const patches = [];
    window.contextMeterAPI = { ...window.contextMeterAPI,
      getExternalEnginesState: async () => state,
      updateExternalEnginesConfig: async patch => {
        patches.push(patch);
        for (const engine of Object.keys(patch)) Object.assign(state.config[engine], patch[engine]);
        return { ok: true, config: state.config };
      }
    };
    ${source}
    initExternalEnginesBar();
    const form = document.createElement('form');
    form.style.cssText = 'position:fixed;bottom:40px;left:20px';
    form.innerHTML = '<textarea></textarea><div style="display:flex;align-items:center;width:320px;flex-wrap:wrap"><button>+</button><div style="display:flex;flex-direction:column"><span style="display:flex"><button type="button">Gemini 4 Neon Medium</button></span></div><button>Send</button></div>';
    document.body.append(form);
    await new Promise(r => setTimeout(r, 400));
    const host = form.querySelector('[data-ag-external-engines]');
    if (!host) return { mounted: false };
    const capsule = host.shadowRoot.querySelector('button');
    const native = form.querySelector('span button');
    const center = el => el.getBoundingClientRect().top + el.offsetHeight / 2;
    const inline = host.previousElementSibling === native.parentElement.parentElement &&
      Math.abs(center(native) - center(capsule)) < 1 && capsule.offsetHeight === 26 &&
      capsule.scrollWidth > capsule.clientWidth && capsule.title.endsWith('DeepSeek-V4.1-Flash ¥8.80') &&
      Math.abs(center(native) - center(host.nextElementSibling)) < 1;
    capsule.click();
    await new Promise(r => setTimeout(r, 20));
    const portal = Array.from(document.querySelectorAll('[data-ag-external-engines]')).find(n => n.shadowRoot?.querySelector('.ee-panel'));
    const panel = portal.shadowRoot.querySelector('.ee-panel');
    const deepseekLabel = panel.querySelectorAll('select')[2].selectedOptions[0].textContent;
    const model = panel.querySelector('select'); model.value = 'gpt-test'; model.dispatchEvent(new Event('change'));
    await new Promise(r => setTimeout(r, 20));
    const efforts = Array.from(panel.querySelectorAll('select')[1].options).map(o => o.value);
    const saved = panel.textContent.includes('已保存并同步');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const closed = panel.hidden;
    for (const dispose of activeDisposers) dispose();
    const cleaned = !host.isConnected && !portal.isConnected; form.remove();
    return { mounted: true, inline, deepseekLabel, patches, efforts, saved, closed, cleaned };
  })()`);
  assert.equal(result.mounted, true);
  assert.equal(result.inline, true);
  assert.equal(result.deepseekLabel, `DeepSeek-V4.1-Flash (${state.config.deepseek.model})`);
  assert.deepEqual(result.patches, [{ codex: { model: 'gpt-test', reasoningEffort: 'high' } }]);
  assert.deepEqual(result.efforts, ['high', 'max']);
  assert.equal(result.saved, true); assert.equal(result.closed, true); assert.equal(result.cleaned, true);
});

async function launchExternalEnginesBrowser(t) {
  const http = require('node:http');
  const { spawn } = require('node:child_process');
  const browser = [process.env.AG_CM_TEST_BROWSER,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
  assert.ok(browser, 'Chromium is required for the isolated component test');
  // Node runs after hooks in registration order. Release the profile before fixture cleanup.
  let ws, proc;
  const server = http.createServer((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><html><body></body></html>'); });
  t.after(async () => { ws?.close(); proc?.kill(); server.close(); await new Promise(resolve => setTimeout(resolve, 200)); });
  const options = fixture(t);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  proc = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', '--user-data-dir=' + options.homeDir, 'http://127.0.0.1:' + server.address().port], { stdio: 'ignore', windowsHide: true });
  let port;
  for (let i = 0; i < 100; i++) {
    try { port = Number(fs.readFileSync(path.join(options.homeDir, 'DevToolsActivePort'), 'utf8').split('\n')[0]); } catch {}
    if (port) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(port, 'isolated Chromium debug port');
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
  let seq = 0;
  const pending = new Map();
  ws.addEventListener('message', event => {
    const message = JSON.parse(String(event.data)), item = pending.get(message.id);
    if (item) { pending.delete(message.id); clearTimeout(item.timer); message.error ? item.reject(new Error('CDP failed')) : item.resolve(message.result); }
  });
  return { close: async () => {}, cdp: { async evaluate(expression) {
    const id = ++seq;
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP evaluation timed out: ' + expression.slice(0, 24))); }, 10000);
      pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
    });
    assert.equal(result.exceptionDetails, undefined, 'component evaluation must succeed');
    return result.result.value;
  } } };
}

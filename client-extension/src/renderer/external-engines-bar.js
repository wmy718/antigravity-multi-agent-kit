// Independent shadow roots keep host React nodes and menu styles untouched.
function initExternalEnginesBar() {
  const api = window.contextMeterAPI;
  if (typeof api?.getExternalEnginesState !== 'function') return;
  const labels = { low: '轻度', medium: '中度', high: '高度', xhigh: '极高', max: '最大' };
  const styles = /* @INSERT_EXTERNAL_ENGINES_STYLES */ '';
  const mounts = new Map();
  let state = null, busy = false, disposed = false, scheduled = null, message = '';
  const element = (tag, text) => { const node = document.createElement(tag); if (text != null) node.textContent = text; return node; };
  function remaining(window) {
    return window ? (window.resetsAt !== null && window.resetsAt <= Date.now() ? 100 : window.remainingPercent) : null;
  }
  function quotaText(window) {
    if (!window) return '暂无额度记录';
    if (window.resetsAt !== null && window.resetsAt <= Date.now()) return '100%（已重置）';
    const minutes = Math.max(0, Math.ceil((window.resetsAt - Date.now()) / 60000));
    return remaining(window) + '%' + (window.resetsAt === null ? '' : ` · ${Math.floor(minutes / 60)}小时${minutes % 60}分后重置`);
  }
  function balanceText() {
    return state?.deepseek.balances?.map(b => b.currency === 'CNY' ? '¥' + b.total_balance : b.total_balance + ' ' + b.currency).join(' / ') || '余额暂不可用';
  }
  function close(mount, focus = false) {
    mount.panel.hidden = true; mount.button.setAttribute('aria-expanded', 'false');
    if (focus) mount.button.focus();
  }
  function position(mount) {
    const rect = mount.button.getBoundingClientRect();
    mount.portal.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 368)) + 'px';
    mount.portal.style.bottom = Math.max(8, window.innerHeight - rect.top + 6) + 'px';
  }
  function render(mount) {
    const config = state?.config, rates = state?.codex.rateLimits;
    const deepseekName = state?.deepseek.models.find(m => m.slug === config.deepseek.model)?.display_name || config?.deepseek.model;
    mount.button.textContent = config ? `Codex ${config.codex.model.replace(/^gpt-/, '').replace(/-astra$/i, '-Astra')}·${labels[config.codex.reasoningEffort]?.replace(/度$/, '') || config.codex.reasoningEffort} (5h ${remaining(rates.primary) ?? '--'}% · 周 ${remaining(rates.secondary) ?? '--'}%) · ${deepseekName} ${balanceText()}` : 'Codex + DeepSeek · 点击加载';
    mount.button.title = mount.button.textContent;
    if (mount.panel.hidden) return;
    mount.panel.replaceChildren();
    const heading = element('strong', '外部执行引擎');
    mount.panel.append(heading);
    const status = element('p', busy ? '正在读取 / 保存…' : message);
    status.setAttribute('role', 'status'); mount.panel.append(status);
    if (!state) { const retry = element('button', '刷新'); retry.disabled = busy; retry.onclick = () => refresh(); mount.panel.append(retry); return; }
    for (const engine of ['codex', 'deepseek']) {
      const section = element('section');
      section.append(element('strong', engine === 'codex' ? 'Codex' : 'DeepSeek'));
      const refreshButton = element('button', '刷新'); refreshButton.disabled = busy; refreshButton.onclick = () => refresh(); section.append(refreshButton);
      const models = state[engine].models;
      const effortKey = engine === 'codex' ? 'reasoningEffort' : 'effort';
      function select(label, value, choices, change) {
        const wrapper = element('label', label), control = element('select');
        for (const choice of choices) { const option = element('option', choice.label); option.value = choice.value; control.append(option); }
        control.value = value; control.disabled = busy;
        control.onchange = () => change(control.value); wrapper.append(control); section.append(wrapper);
      }
      select('模型', config[engine].model, models.map(m => ({ value: m.slug, label: m.display_name === m.slug ? m.slug : `${m.display_name} (${m.slug})` })), model => {
        const supported = models.find(m => m.slug === model).supported_reasoning_levels;
        save({ [engine]: { model, [effortKey]: supported.includes(config[engine][effortKey]) ? config[engine][effortKey] : supported[0] } });
      });
      const supported = models.find(m => m.slug === config[engine].model)?.supported_reasoning_levels || ['low', 'medium', 'high', 'xhigh'];
      const efforts = [...new Set([...supported, config[engine][effortKey]])];
      select('思考强度', config[engine][effortKey], efforts.map(value => ({ value, label: (labels[value] || value) + (supported.includes(value) ? '' : '（当前值）') })), value => save({ [engine]: { [effortKey]: value } }));
      if (engine === 'codex') {
        for (const [key, label] of [['primary', '5 小时剩余'], ['secondary', '每周剩余']]) {
          const row = element('p'); row.dataset.quota = key; row.textContent = label + ' · ' + quotaText(rates[key]);
          const progress = element('progress'); progress.max = 100; progress.value = remaining(rates[key]) || 0; progress.setAttribute('aria-label', label);
          section.append(row, progress);
        }
      } else {
        section.append(element('p', balanceText() + (state.deepseek.is_available === false ? '（账户不可用）' : '')));
        if (state.deepseek.status !== 'ok') section.append(element('small', state.deepseek.status === 'missing-token' ? '未配置凭据，使用默认模型列表' : '接口暂不可用，模型列表已降级'));
      }
      mount.panel.append(section);
    }
    position(mount);
  }
  function renderAll() { if (!disposed) mounts.forEach(render); }
  async function refresh() {
    if (busy || disposed) return;
    busy = true; renderAll();
    try { const result = await api.getExternalEnginesState(); if (result?.ok) { state = result; message = ''; } else message = '读取失败，请重试'; }
    catch { message = '读取失败，请重试'; }
    finally { busy = false; renderAll(); }
  }
  async function save(patch) {
    if (busy || disposed) return;
    busy = true; renderAll();
    try {
      const result = await api.updateExternalEnginesConfig(patch);
      if (result.config) state.config = result.config;
      message = result.ok ? '已保存并同步' : result.saved ? '已保存，但终端配置同步失败；请检查文件后重试' : '保存失败，请重试';
    } catch { message = '保存失败，请重试'; }
    finally { busy = false; renderAll(); }
  }
  function toolbarAnchor(button, scope) {
    let fallback = null;
    for (let item = button; item !== scope && item.parentElement; item = item.parentElement) {
      const row = item.parentElement;
      const css = getComputedStyle(row);
      if (!['flex', 'inline-flex'].includes(css.display) || css.flexDirection !== 'row') continue;
      fallback ||= item;
      // Skip single-control wrappers, even when they use flex for centering.
      if (Array.from(row.children).some(peer => peer !== item &&
        (peer.matches('button, [role="button"]') || peer.querySelector('button, [role="button"]')))) return item;
    }
    return fallback;
  }
  function place(anchor, host) {
    const row = anchor.parentElement;
    if (anchor.nextElementSibling !== host) anchor.after(host);
    // A zero basis keeps wrapping toolbars from breaking before the capsule.
    host.style.flex = getComputedStyle(row).flexWrap === 'nowrap' ? '0 1 auto' : '1 1 0px';
  }
  function mountAt(button, scope) {
    const anchor = toolbarAnchor(button, scope);
    const existing = mounts.get(button);
    if (!anchor) {
      if (existing) { existing.host.remove(); existing.portal.remove(); mounts.delete(button); }
      return;
    }
    if (existing) {
      place(anchor, existing.host);
      return;
    }
    const host = element('span'); host.dataset.agExternalEngines = 'true';
    const root = host.attachShadow({ mode: 'open' }), style = element('style', styles), capsule = element('button');
    capsule.className = 'ee-capsule'; capsule.type = 'button'; capsule.setAttribute('aria-expanded', 'false'); capsule.setAttribute('aria-haspopup', 'dialog');
    root.append(style, capsule); host.style.cssText = 'display:inline-flex;align-items:center;align-self:center;min-width:0;max-width:100%;flex:0 1 auto;margin-inline-start:4px;vertical-align:middle';
    place(anchor, host);
    const portal = element('div'); portal.dataset.agExternalEngines = 'true'; portal.style.cssText = 'position:fixed;z-index:2147483647;';
    const panelRoot = portal.attachShadow({ mode: 'open' }), panel = element('div'); panel.className = 'ee-panel'; panel.hidden = true; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', '外部执行引擎');
    panelRoot.append(element('style', styles), panel); document.body.append(portal);
    const mount = { host, button: capsule, portal, panel }; mounts.set(button, mount);
    capsule.onclick = () => {
      const opening = panel.hidden; mounts.forEach(m => close(m));
      if (opening) { panel.hidden = false; capsule.setAttribute('aria-expanded', 'true'); render(mount); position(mount); panel.querySelector('button,select')?.focus(); refresh(); }
    };
    render(mount);
    if (!state) refresh();
  }
  function scan() {
    scheduled = null;
    if (disposed) return;
    for (const [button, mount] of mounts) if (!button.isConnected || !mount.host.isConnected) { mount.host.remove(); mount.portal.remove(); mounts.delete(button); }
    for (const editor of document.querySelectorAll('[contenteditable="true"], textarea')) {
      let scope = editor.parentElement;
      for (let depth = 0; scope && depth < 6; depth++, scope = scope.parentElement) {
        if (scope === document.body) break;
        const button = Array.from(scope.querySelectorAll('button, [role="button"]')).find(node => {
          const text = (node.textContent || '').trim();
          return text.length < 100 && /\b(Gemini|Claude|GPT)\b/i.test(text) && node.getBoundingClientRect().width > 0 && !node.closest('[role="dialog"], [role="menu"], [data-testid="chat-message"]');
        });
        if (button) { mountAt(button, scope); break; }
      }
    }
  }
  const observer = new MutationObserver(records => {
    if (records.every(r => r.target.closest?.('[data-ag-external-engines]'))) return;
    if (!scheduled) scheduled = setTimeout(scan, 300);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  const outside = event => mounts.forEach(m => { if (!event.composedPath().includes(m.host) && !event.composedPath().includes(m.portal)) close(m); });
  const escape = event => { if (event.key === 'Escape') mounts.forEach(m => { if (!m.panel.hidden) { event.stopPropagation(); close(m, true); } }); };
  const reposition = () => mounts.forEach(m => { if (!m.panel.hidden) position(m); });
  document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', escape, true);
  window.addEventListener('resize', reposition); window.addEventListener('scroll', reposition, true);
  const ticker = setInterval(() => {
    if (document.hidden || !state) return;
    mounts.forEach(m => {
      // Update only countdown text: never replace focused controls on a timer.
      m.panel.querySelectorAll('[data-quota]').forEach(row => { const key = row.dataset.quota; row.textContent = (key === 'primary' ? '5 小时剩余' : '每周剩余') + ' · ' + quotaText(state.codex.rateLimits[key]); row.nextElementSibling.value = remaining(state.codex.rateLimits[key]) || 0; });
      if (m.panel.hidden) render(m);
    });
  }, 30000);
  const poll = setInterval(() => { if (!document.hidden && mounts.size) refresh(); }, 60000);
  activeDisposers.add(() => {
    disposed = true; observer.disconnect(); clearTimeout(scheduled); clearInterval(ticker); clearInterval(poll);
    document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', escape, true);
    window.removeEventListener('resize', reposition); window.removeEventListener('scroll', reposition, true);
    mounts.forEach(m => { m.host.remove(); m.portal.remove(); }); mounts.clear();
  });
  scan();
}

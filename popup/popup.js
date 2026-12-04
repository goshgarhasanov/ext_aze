import { parseTarget, storeInfo, storePageUrl, cleanTitle, storeFromUpdateUrl, browserVersion } from '../lib/stores.js';
import { getSettings, setSettings, getHistory, removeHistory, clearHistory, DEFAULTS } from '../lib/settings.js';
import { formatBytes, timeAgo, html, raw, render, buildFilename } from '../lib/format.js';
import { ICONS, hydrateIcons } from '../lib/icons.js';
import { initTheme, toggleTheme, effectiveTheme } from '../lib/theme.js';

const $ = (sel, root = document) => root.querySelector(sel);
const icon = (name) => raw(`<span data-icon="${name}">${ICONS[name]}</span>`);
const params = new URLSearchParams(location.search);

let settings = { ...DEFAULTS };
let activeView = 'page';
let lastView = 'page';

/* ---------- utilities ---------- */

let toastTimer;
function toast(text, tone = '') {
  const el = $('#toast');
  el.textContent = text;
  el.className = `toast show ${tone}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, tone === 'bad' ? 4200 : 2200);
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied');
  } catch {
    toast('Could not copy', 'bad');
  }
}

const progressHandlers = new Map();
chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'progress') progressHandlers.get(msg.jobId)?.(msg);
});

/** Ask the service worker to download; `onProgress` gets phase updates. */
async function requestDownload({ target, input, format }, onProgress) {
  const jobId = crypto.randomUUID();
  if (onProgress) progressHandlers.set(jobId, onProgress);
  try {
    const res = await chrome.runtime.sendMessage({ type: 'download', target, input, format, jobId });
    return res || { ok: false, error: { message: 'No response from ext_aze. Try again.' } };
  } catch (e) {
    return { ok: false, error: { message: e?.message || 'ext_aze could not start the download.' } };
  } finally {
    progressHandlers.delete(jobId);
  }
}

function openInspector(src) {
  chrome.tabs.create({ url: chrome.runtime.getURL(`inspector/inspector.html${src ? `?src=${encodeURIComponent(src)}` : ''}`) });
  window.close();
}

function phaseText(p) {
  if (p.phase === 'resolve') return ['Contacting store', null];
  if (p.phase === 'download') {
    if (p.total) return [`Downloading · ${formatBytes(p.loaded)} of ${formatBytes(p.total)}`, p.loaded / p.total];
    return [`Downloading · ${formatBytes(p.loaded || 0)}`, null];
  }
  if (p.phase === 'process') return ['Packing files', 1];
  return ['Working', null];
}

/* ---------- views ---------- */

function setView(view) {
  if (view !== 'settings') lastView = view;
  activeView = view;
  for (const v of ['page', 'installed', 'history', 'settings']) $(`#view-${v}`).hidden = v !== view;
  for (const b of document.querySelectorAll('.tabs [role="tab"]')) b.setAttribute('aria-selected', String(b.dataset.view === view));
  $('#settingsBtn').setAttribute('aria-pressed', String(view === 'settings'));
  if (view === 'installed') renderInstalled();
  if (view === 'history') renderHistory();
  if (view === 'settings') renderSettings();
}

/* ---------- this page ---------- */

let pageTarget = null;
let pageTitle = '';

async function detectPage() {
  let tab;
  try {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch { /* no tab access */ }
  pageTarget = tab?.url ? parseTarget(tab.url, settings.defaultStore) : null;
  pageTitle = cleanTitle(tab?.title || '');
  renderDetected();
}

function renderDetected(state = null) {
  const box = $('#detected');
  if (!pageTarget) {
    render(box, html`
      <div class="empty-page">
        <h2>No extension on this tab</h2>
        <p>Open a listing in one of these stores, or paste a link below.</p>
        <div class="store-list">
          <a href="https://chromewebstore.google.com/" target="_blank" rel="noreferrer">Chrome Web Store ${icon('external')}</a>
          <a href="https://microsoftedge.microsoft.com/addons/" target="_blank" rel="noreferrer">Edge Add-ons ${icon('external')}</a>
          <a href="https://addons.opera.com/extensions/" target="_blank" rel="noreferrer">Opera ${icon('external')}</a>
          <a href="https://addons.mozilla.org/firefox/" target="_blank" rel="noreferrer">Firefox ${icon('external')}</a>
        </div>
      </div>`);
    return;
  }
  const info = storeInfo(pageTarget.store);
  const ident = pageTarget.id || pageTarget.slug;
  const name = pageTitle || ident;
  const pref = settings.format;
  const packed = info.packed.toUpperCase();
  const busy = state?.busy;

  render(box, html`
    <div class="det-body">
      <div class="det-store"><span>${info.label}</span>
        <a href="${storePageUrl(pageTarget)}" target="_blank" rel="noreferrer" title="Open listing">${icon('external')}</a></div>
      <div class="det-name">${name}</div>
      <div class="det-id"><span class="mono">${ident}</span>
        <button class="icon-btn" type="button" data-copy="${ident}" aria-label="Copy ID">${icon('copy')}</button></div>
    </div>
    <div class="det-actions">
      <button class="btn ${pref === 'zip' ? 'solid' : ''}" type="button" data-fmt="zip" ${busy ? 'disabled' : ''}>${icon('download')}ZIP</button>
      <button class="btn ${pref === 'crx' ? 'solid' : ''}" type="button" data-fmt="crx" ${busy ? 'disabled' : ''}>${icon('download')}${packed}</button>
      <button class="btn" type="button" data-inspect ${busy ? 'disabled' : ''} title="Look inside">${icon('inspect')}</button>
    </div>
    ${state ? html`
      <div class="det-progress ${state.tone || ''}">
        <div class="line"><b>${state.text}</b><span class="num">${state.right || ''}</span></div>
        <div class="progress ${state.pct == null ? 'indet' : ''}"><i style="width:${state.pct == null ? '' : Math.round(state.pct * 100) + '%'}"></i></div>
      </div>` : ''}`);
}

async function downloadPage(format) {
  renderDetected({ busy: true, text: 'Contacting store', pct: null });
  const res = await requestDownload({ target: pageTarget, format }, (p) => {
    const [text, pct] = phaseText(p);
    renderDetected({ busy: true, text, pct });
  });
  if (res.ok && !res.cancelled) {
    pageTitle = res.meta.name || pageTitle;
    renderDetected({ tone: 'ok', text: `Saved ${res.files.length > 1 ? `${res.files.length} files` : res.files[0].split('/').pop()}`, right: formatBytes(res.meta.size) });
    refreshHistoryCount();
  } else if (res.cancelled) {
    renderDetected();
  } else {
    renderDetected({ tone: 'bad', text: res.error?.message || 'Download failed' });
  }
}

$('#detected').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.copy) copy(b.dataset.copy);
  else if (b.dataset.fmt) downloadPage(b.dataset.fmt);
  else if (b.hasAttribute('data-inspect')) openInspector(storePageUrl(pageTarget));
});

/* ---------- fetch box (bulk) ---------- */

function parseLines() {
  const lines = $('#fetchInput').value.split(/[\n,\s]+/).map((l) => l.trim()).filter(Boolean);
  const seen = new Set();
  const good = [];
  const bad = [];
  for (const line of lines) {
    const t = parseTarget(line, settings.defaultStore);
    if (!t) bad.push(line);
    else if (!seen.has(t.key)) { seen.add(t.key); good.push(t); }
  }
  return { good, bad, total: lines.length };
}

function updateHint() {
  const { good, bad, total } = parseLines();
  const hint = $('#fetchHint');
  if (!total) { hint.className = 'hint'; hint.textContent = 'Chrome · Edge · Opera · Firefox'; return; }
  if (bad.length) { hint.className = 'hint bad'; hint.textContent = `Not recognised: ${bad[0]}${bad.length > 1 ? ` +${bad.length - 1}` : ''}`; return; }
  hint.className = 'hint ok';
  hint.textContent = good.length === 1 ? `${storeInfo(good[0].store).short} · ${good[0].id || good[0].slug}` : `${good.length} items ready`;
}

async function runQueue(format) {
  const { good, bad } = parseLines();
  if (bad.length) { toast(`Can't read "${bad[0]}"`, 'bad'); return; }
  if (!good.length) { $('#fetchInput').focus(); toast('Paste a link or an ID first'); return; }

  const list = $('#queue');
  list.innerHTML = '';
  const rows = good.map((t) => {
    const li = document.createElement('li');
    render(li, html`<span class="q-name mono">${t.id || t.slug}</span><span class="q-state">Queued</span>`);
    list.appendChild(li);
    return { t, li };
  });

  const setRow = (row, { name, state, tone = '', pct, err }) => {
    row.li.className = tone;
    render(row.li, html`
      <span class="q-name ${name ? '' : 'mono'}">${name || row.t.id || row.t.slug}</span>
      <span class="q-state">${state}</span>
      ${tone ? '' : html`<div class="progress ${pct == null ? 'indet' : ''}"><i style="width:${pct == null ? '' : Math.round(pct * 100) + '%'}"></i></div>`}
      ${err ? html`<span class="q-err">${err}</span>` : ''}`);
  };

  const buttons = ['#fetchZip', '#fetchCrx', '#fetchInspect'].map((s) => $(s));
  buttons.forEach((b) => { b.disabled = true; });

  // Two at a time keeps stores happy and still feels quick.
  let next = 0;
  let okCount = 0;
  const worker = async () => {
    while (next < rows.length) {
      const row = rows[next++];
      setRow(row, { state: 'Starting', pct: null });
      const res = await requestDownload({ target: row.t, format }, (p) => {
        const [text, pct] = phaseText(p);
        setRow(row, { state: text.replace('Downloading · ', ''), pct });
      });
      if (res.ok && !res.cancelled) { okCount++; setRow(row, { name: `${res.meta.name} ${res.meta.version}`, state: formatBytes(res.meta.size), tone: 'ok' }); }
      else if (res.cancelled) setRow(row, { state: 'Cancelled', tone: 'bad' });
      else setRow(row, { state: 'Failed', tone: 'bad', err: res.error?.message });
    }
  };
  await Promise.all([worker(), worker()]);
  buttons.forEach((b) => { b.disabled = false; });
  refreshHistoryCount();
  if (rows.length > 1) toast(`${okCount} of ${rows.length} downloaded`, okCount === rows.length ? '' : 'bad');
}

$('#fetchInput').addEventListener('input', updateHint);
$('#fetchInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); runQueue(settings.format); }
});
$('#fetchZip').addEventListener('click', () => runQueue('zip'));
$('#fetchCrx').addEventListener('click', () => runQueue('crx'));
$('#fetchInspect').addEventListener('click', () => {
  const { good, bad } = parseLines();
  if (!good.length || bad.length) { toast('Paste one valid link or ID to inspect', 'bad'); return; }
  openInspector(storePageUrl(good[0]));
});

/* ---------- installed ---------- */

let installedCache = null;
let installedFilter = '';

function installedStore(ext) {
  if (ext.installType === 'development') return null;
  return storeFromUpdateUrl(ext.updateUrl) || (ext.installType === 'normal' && !ext.updateUrl ? 'chrome' : null);
}

function bestIcon(ext) {
  const icons = (ext.icons || []).slice().sort((a, b) => a.size - b.size);
  return (icons.find((i) => i.size >= 32) || icons[icons.length - 1])?.url || null;
}

async function renderInstalled() {
  const view = $('#view-installed');
  const has = await chrome.permissions.contains({ permissions: ['management'] }).catch(() => false);
  if (!has) {
    render(view, html`
      <div class="empty">
        <h3>See your installed extensions</h3>
        <p>ext_aze needs permission to list them. Nothing leaves your browser.</p>
        <button class="btn solid" type="button" id="grantMgmt">Allow access</button>
      </div>`);
    $('#grantMgmt').addEventListener('click', async () => {
      const ok = await chrome.permissions.request({ permissions: ['management'] }).catch(() => false);
      if (ok) renderInstalled(); else toast('Permission was not granted', 'bad');
    });
    return;
  }

  if (!installedCache) {
    const all = await chrome.management.getAll();
    installedCache = all
      .filter((x) => x.id !== chrome.runtime.id && (x.type === 'extension' || x.type === 'theme' || x.type === 'hosted_app' || x.type === 'packaged_app'))
      .sort((a, b) => (b.enabled - a.enabled) || a.name.localeCompare(b.name));
  }

  if (!$('#instSearch', view)) {
    render(view, html`
      <div class="list-tools">
        <input class="field" id="instSearch" type="search" placeholder="Filter ${installedCache.length} extensions" autocomplete="off">
        <button class="icon-btn" id="instExport" type="button" title="Export list as JSON" aria-label="Export list">${icon('export')}</button>
      </div>
      <ul class="list" id="instList"></ul>
      <div class="section-foot"><span id="instNote"></span></div>`);
    $('#instSearch').addEventListener('input', (e) => { installedFilter = e.target.value.toLowerCase(); paintInstalled(); });
    $('#instExport').addEventListener('click', exportInstalled);
    $('#instList').addEventListener('click', onInstalledClick);
  }
  paintInstalled();
}

function paintInstalled() {
  const q = installedFilter;
  const items = installedCache.filter((x) => !q || x.name.toLowerCase().includes(q) || x.id.includes(q));
  const unpacked = installedCache.filter((x) => x.installType === 'development').length;
  $('#instNote').textContent = unpacked ? `${unpacked} unpacked · not on a store` : '';
  if (!items.length) {
    render($('#instList'), html`<li class="empty"><p>Nothing matches “${q}”.</p></li>`);
    return;
  }
  render($('#instList'), html`${items.map((x) => {
    const store = installedStore(x);
    const img = bestIcon(x);
    return html`
      <li class="row ${x.enabled ? '' : 'off'}" data-id="${x.id}" data-store="${store || ''}">
        ${img ? html`<img src="${img}" alt="" loading="lazy">` : html`<span class="ph">${icon('crate')}</span>`}
        <div class="row-main">
          <div class="row-title"><b title="${x.name}">${x.name}</b><span class="mono">${x.version}</span></div>
          <div class="row-sub">${store ? storeInfo(store).short : x.installType === 'development' ? 'Unpacked' : 'Self-hosted'}${x.enabled ? '' : ' · disabled'}</div>
        </div>
        <div class="row-actions">
          ${store ? html`
            <button class="txt" type="button" data-fmt="zip" title="Download ZIP">ZIP</button>
            <button class="txt" type="button" data-fmt="crx" title="Download CRX">CRX</button>
            <button class="icon-btn" type="button" data-inspect title="Inspect">${icon('inspect')}</button>`
          : html`<span class="row-state">—</span>`}
        </div>
      </li>`;
  })}`);
}

async function onInstalledClick(e) {
  const b = e.target.closest('button');
  const row = e.target.closest('.row');
  if (!b || !row || !row.dataset.store) return;
  const target = { store: row.dataset.store, id: row.dataset.id };
  if (b.hasAttribute('data-inspect')) { openInspector(storePageUrl(target)); return; }
  const actions = $('.row-actions', row);
  const before = actions.innerHTML;
  row.classList.add('busy');
  actions.innerHTML = '<span class="row-state">Starting…</span>';
  const res = await requestDownload({ target, format: b.dataset.fmt }, (p) => {
    const st = $('.row-state', row);
    if (st) st.textContent = p.phase === 'download' && p.total ? `${Math.round((p.loaded / p.total) * 100)}%` : p.phase === 'download' ? formatBytes(p.loaded) : 'Working…';
  });
  row.classList.remove('busy');
  actions.innerHTML = before;
  if (res.ok && !res.cancelled) { toast(`Saved ${res.meta.name}`); refreshHistoryCount(); }
  else if (!res.ok) toast(res.error?.message || 'Download failed', 'bad');
}

function exportInstalled() {
  const data = installedCache.map((x) => {
    const store = installedStore(x);
    return {
      name: x.name, id: x.id, version: x.version, enabled: x.enabled, type: x.type,
      installType: x.installType, store, storeUrl: store ? storePageUrl({ store, id: x.id }) : null,
      permissions: x.permissions, hostPermissions: x.hostPermissions,
    };
  });
  const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), browser: browserVersion(), extensions: data }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  chrome.downloads.download({ url, filename: `ext_aze-installed-${new Date().toISOString().slice(0, 10)}.json`, saveAs: settings.saveAs })
    .then(() => toast(`Exported ${data.length} extensions`))
    .catch((e) => { if (!/cancel/i.test(String(e?.message))) toast('Export failed', 'bad'); })
    .finally(() => setTimeout(() => URL.revokeObjectURL(url), 60_000));
}

/* ---------- history ---------- */

async function refreshHistoryCount() {
  const list = await getHistory();
  $('#historyCount').textContent = list.length ? String(list.length) : '';
  if (activeView === 'history') renderHistory();
}

async function renderHistory() {
  const view = $('#view-history');
  const list = await getHistory();
  if (!list.length) {
    render(view, html`<div class="empty"><h3>Nothing yet</h3><p>Packages you download show up here so you can grab them again in one click.</p></div>`);
    return;
  }
  render(view, html`
    <ul class="list">
      ${list.map((h) => html`
        <li class="row" data-at="${h.at}">
          <span class="ph">${icon(h.format === 'crx' ? 'crate' : 'file')}</span>
          <div class="row-main">
            <div class="row-title"><b title="${h.name}">${h.name}</b><span class="mono">${h.version}</span></div>
            <div class="row-sub"><span>${storeInfo(h.store).short}</span><span>·</span><span>${(h.format || 'zip').toUpperCase()}</span><span>·</span><span>${formatBytes(h.size)}</span><span>·</span><span>${timeAgo(h.at)}</span></div>
          </div>
          <div class="row-actions">
            <button class="icon-btn" type="button" data-act="again" title="Download again">${icon('redo')}</button>
            <button class="icon-btn" type="button" data-act="inspect" title="Inspect">${icon('inspect')}</button>
            <button class="icon-btn" type="button" data-act="remove" title="Remove from history">${icon('close')}</button>
          </div>
        </li>`)}
    </ul>
    <div class="section-foot"><span>${list.length} item${list.length === 1 ? '' : 's'}</span><button class="link" type="button" id="clearHistory">Clear history</button></div>`);

  $('#clearHistory').addEventListener('click', async (e) => {
    if (e.target.dataset.confirm !== '1') {
      e.target.dataset.confirm = '1';
      e.target.textContent = 'Click again to clear';
      setTimeout(() => { e.target.dataset.confirm = ''; e.target.textContent = 'Clear history'; }, 3000);
      return;
    }
    await clearHistory();
    refreshHistoryCount();
    renderHistory();
  });

  view.querySelector('.list').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    const row = e.target.closest('.row');
    if (!b || !row) return;
    const at = Number(row.dataset.at);
    const item = list.find((h) => h.at === at);
    if (!item) return;
    if (b.dataset.act === 'remove') { await removeHistory(at); refreshHistoryCount(); renderHistory(); return; }
    if (b.dataset.act === 'inspect') { openInspector(storePageUrl(item.target)); return; }
    b.disabled = true;
    const res = await requestDownload({ target: item.target, format: item.format });
    b.disabled = false;
    if (res.ok && !res.cancelled) { toast(`Saved ${res.meta.name} ${res.meta.version}`); refreshHistoryCount(); }
    else if (!res.ok) toast(res.error?.message || 'Download failed', 'bad');
  });
}

/* ---------- settings ---------- */

function seg(name, value, options) {
  return html`<div class="seg" role="group" data-setting="${name}">${options.map(([v, label]) =>
    html`<button type="button" data-value="${v}" aria-pressed="${String(value === v)}">${label}</button>`)}</div>`;
}

function filenamePreview() {
  const name = buildFilename(settings, { name: pageTitle || 'uBlock Origin Lite', version: '2025.1.20', id: 'ddkjiahejlhfcafbddmgiahcphecmpfh', store: 'chrome' }, settings.format === 'crx' ? 'crx' : 'zip');
  const slash = name.lastIndexOf('/');
  return slash < 0 ? html`<b>${name}</b>` : html`${name.slice(0, slash + 1)}<b>${name.slice(slash + 1)}</b>`;
}

function renderSettings() {
  const view = $('#view-settings');
  render(view, html`
    <div class="settings-head">
      <button class="icon-btn" type="button" id="settingsBack" aria-label="Back">${icon('back')}</button>
      <h2>Settings</h2>
    </div>
    <div class="set-group">
      <h3>Appearance</h3>
      <div class="set-row"><span class="lbl">Theme</span>${seg('theme', settings.theme, [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']])}</div>
    </div>
    <div class="set-group">
      <h3>Downloads</h3>
      <div class="set-row"><span class="lbl">Preferred format<small>Highlighted button and Ctrl+Enter</small></span>${seg('format', settings.format, [['zip', 'ZIP'], ['crx', 'CRX'], ['both', 'Both']])}</div>
      <div class="set-row"><span class="lbl">Bare IDs open in</span>${seg('defaultStore', settings.defaultStore, [['chrome', 'Chrome'], ['edge', 'Edge']])}</div>
      <div class="set-stack">
        <label class="lbl" for="setTemplate">File name</label>
        <input class="field mono" id="setTemplate" value="${settings.template}" spellcheck="false" autocomplete="off">
        <div class="tokens">${['{name}', '{version}', '{id}', '{store}', '{date}'].map((t) => html`<button type="button" data-token="${t}">${t}</button>`)}</div>
      </div>
      <div class="set-stack">
        <label class="lbl" for="setFolder">Subfolder in Downloads</label>
        <input class="field mono" id="setFolder" value="${settings.folder}" placeholder="optional, e.g. extensions" spellcheck="false" autocomplete="off">
        <div class="preview" id="namePreview">${filenamePreview()}</div>
      </div>
      <div class="set-row"><span class="lbl">Ask where to save each file</span>
        <label class="switch"><input type="checkbox" data-bool="saveAs" ${settings.saveAs ? 'checked' : ''}><span></span></label></div>
    </div>
    <div class="set-group">
      <h3>Store pages</h3>
      <div class="set-row"><span class="lbl">Show download bar<small>Floating bar on listing pages</small></span>
        <label class="switch"><input type="checkbox" data-bool="storeButton" ${settings.storeButton ? 'checked' : ''}><span></span></label></div>
      <div class="set-stack">
        <label class="lbl" for="setProd">Browser version sent to stores</label>
        <input class="field mono" id="setProd" value="${settings.prodVersion}" placeholder="auto · ${browserVersion()}" spellcheck="false" autocomplete="off">
      </div>
    </div>
    <div class="set-foot">
      <button class="link" type="button" id="resetSettings">Reset to defaults</button>
      <span class="muted mono">${chrome.runtime.getManifest().version}</span>
    </div>`);

  $('#settingsBack').addEventListener('click', () => setView(lastView));
  view.querySelectorAll('.seg').forEach((g) => g.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    await save({ [g.dataset.setting]: b.dataset.value });
    g.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  }));
  view.querySelectorAll('[data-bool]').forEach((cb) => cb.addEventListener('change', () => save({ [cb.dataset.bool]: cb.checked })));

  const tpl = $('#setTemplate');
  let saveTimer;
  const debounced = (patch) => { clearTimeout(saveTimer); saveTimer = setTimeout(() => save(patch, false), 250); };
  tpl.addEventListener('input', () => { settings.template = tpl.value; render($('#namePreview'), filenamePreview()); debounced({ template: tpl.value }); });
  $('#setFolder').addEventListener('input', (e) => { settings.folder = e.target.value; render($('#namePreview'), filenamePreview()); debounced({ folder: e.target.value }); });
  $('#setProd').addEventListener('change', (e) => {
    const v = e.target.value.trim();
    if (v && !/^\d+(\.\d+){0,3}$/.test(v)) { toast('Use a version like 131.0.0.0', 'bad'); return; }
    save({ prodVersion: v });
  });
  view.querySelector('.tokens').addEventListener('click', (e) => {
    const t = e.target.closest('[data-token]')?.dataset.token;
    if (!t) return;
    const pos = tpl.selectionStart ?? tpl.value.length;
    tpl.value = tpl.value.slice(0, pos) + t + tpl.value.slice(tpl.selectionEnd ?? pos);
    tpl.focus();
    tpl.setSelectionRange(pos + t.length, pos + t.length);
    tpl.dispatchEvent(new Event('input'));
  });
  $('#resetSettings').addEventListener('click', async () => {
    await chrome.storage.sync.clear();
    await setSettings({ theme: 'system' });
    settings = await getSettings();
    renderSettings();
    toast('Settings reset');
  });
}

async function save(patch, quiet = true) {
  Object.assign(settings, patch);
  try {
    await setSettings(patch);
  } catch {
    toast('Could not save settings', 'bad');
    return;
  }
  if ('format' in patch || 'defaultStore' in patch) { renderDetected(); updateHint(); }
  if (!quiet) return;
  if ('theme' in patch) syncThemeIcon();
}

/* ---------- boot ---------- */

function syncThemeIcon() {
  const btn = $('#themeBtn');
  const dark = effectiveTheme() === 'dark';
  btn.innerHTML = `<span data-icon="${dark ? 'sun' : 'moon'}">${ICONS[dark ? 'sun' : 'moon']}</span>`;
  btn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
  btn.title = btn.getAttribute('aria-label');
}

async function boot() {
  hydrateIcons();
  settings = await getSettings();
  await initTheme(syncThemeIcon);
  $('#ver').textContent = `v${chrome.runtime.getManifest().version}`;

  document.querySelectorAll('.tabs [role="tab"]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  $('#settingsBtn').addEventListener('click', () => setView(activeView === 'settings' ? lastView : 'settings'));
  $('#themeBtn').addEventListener('click', async () => {
    const next = await toggleTheme();
    settings.theme = next;
    syncThemeIcon();
    if (activeView === 'settings') renderSettings();
  });
  $('#openInspector').addEventListener('click', () => openInspector(''));
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement?.tagName !== 'TEXTAREA' && document.activeElement?.tagName !== 'INPUT') {
      e.preventDefault();
      setView('page');
      $('#fetchInput').focus();
    }
  });

  if (params.get('embed') === '1') document.body.classList.add('embed');
  const start = params.get('view');
  if (start && ['page', 'installed', 'history', 'settings'].includes(start)) setView(start);

  refreshHistoryCount();
  await detectPage();
}

boot();

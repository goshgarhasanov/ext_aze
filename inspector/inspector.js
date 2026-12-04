import { parseTarget, storeInfo, storePageUrl } from '../lib/stores.js';
import { getSettings, getHistory, addHistory } from '../lib/settings.js';
import { fetchPackage, describePackage, unpackBytes } from '../lib/pipeline.js';
import { verifyCrx } from '../lib/crx.js';
import { extract, findEntry } from '../lib/zip.js';
import { analyzeManifest, scanCode } from '../lib/analyze.js';
import { pickIcon } from '../lib/manifest.js';
import { highlightLines, languageFor } from '../lib/highlight.js';
import { formatBytes, formatNumber, timeAgo, buildFilename, html, raw, render } from '../lib/format.js';
import { ICONS, hydrateIcons } from '../lib/icons.js';
import { initTheme, toggleTheme, effectiveTheme } from '../lib/theme.js';

const $ = (sel, root = document) => root.querySelector(sel);
const icon = (name) => raw(`<span data-icon="${name}">${ICONS[name]}</span>`);
const app = $('#app');

let settings;
let state = null; // loaded package state
let loadSeq = 0;
let tab = 'overview';
const objectUrls = new Set();

/* ---------- small helpers ---------- */

let toastTimer;
function toast(text, tone = '') {
  const el = $('#toast');
  el.textContent = text;
  el.className = `toast show ${tone}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, tone === 'bad' ? 4500 : 2200);
}

async function copy(text, label = 'Copied') {
  try { await navigator.clipboard.writeText(text); toast(label); } catch { toast('Could not copy', 'bad'); }
}

function objectUrl(bytes, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  objectUrls.add(url);
  return url;
}

function releaseUrls() {
  for (const u of objectUrls) URL.revokeObjectURL(u);
  objectUrls.clear();
}

async function sha256(bytes) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function saveBytes(bytes, filename, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  try {
    await chrome.downloads.download({ url, filename, saveAs: settings.saveAs, conflictAction: 'uniquify' });
    return true;
  } catch (e) {
    if (/cancel/i.test(String(e?.message))) return false;
    throw e;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  }
}

const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', ico: 'image/x-icon', bmp: 'image/bmp', avif: 'image/avif' };
const TEXT_EXT = /\.(m?js|cjs|ts|jsx|tsx|json|map|css|scss|less|html?|xhtml|xml|svg|txt|md|csv|yml|yaml|webmanifest|license|txt|pem|sh|py|rules)$/i;

function extOf(name) {
  return (name.match(/\.([^./]+)$/)?.[1] || '').toLowerCase();
}

function looksText(bytes) {
  const n = Math.min(bytes.length, 8000);
  for (let i = 0; i < n; i++) if (bytes[i] === 0) return false;
  return true;
}

/* ---------- loading ---------- */

const STEPS = [
  ['fetch', 'Download package'],
  ['unpack', 'Read archive and manifest'],
  ['verify', 'Check signatures'],
  ['scan', 'Scan code'],
];

function renderLoading(title, src) {
  render(app, html`
    <section class="loading">
      <h2>${title}</h2>
      <div class="src mono">${src}</div>
      <ol class="steps">${STEPS.map(([id, label]) => html`<li data-step="${id}"><span class="dot"></span><span>${label}</span><span class="t"></span></li>`)}</ol>
      <div class="progress indet" id="loadBar" hidden><i></i></div>
      <div id="loadError"></div>
    </section>`);
}

function stepState(id, cls, note = '') {
  const li = app.querySelector(`[data-step="${id}"]`);
  if (!li) return;
  li.className = cls;
  if (note !== null) $('.t', li).textContent = note;
}

async function timed(id, fn) {
  const t0 = performance.now();
  stepState(id, 'active', '');
  try {
    const r = await fn();
    stepState(id, 'done', `${Math.max(1, Math.round(performance.now() - t0))} ms`);
    return r;
  } catch (e) {
    stepState(id, 'fail', '');
    throw e;
  }
}

async function load(getPkg, { title, src, target }) {
  const seq = ++loadSeq;
  releaseUrls();
  state = null;
  tab = 'overview';
  renderLoading(title, src);
  const bar = $('#loadBar');
  const stale = () => seq !== loadSeq;

  try {
    const pkg = await timed('fetch', () => getPkg((p) => {
      if (stale() || p.phase !== 'download') return;
      bar.hidden = false;
      if (p.total) { bar.classList.remove('indet'); bar.firstElementChild.style.width = `${(p.loaded / p.total) * 100}%`; }
      stepState('fetch', 'active', p.total ? `${formatBytes(p.loaded)} / ${formatBytes(p.total)}` : formatBytes(p.loaded));
    }));
    if (stale()) return;
    bar.hidden = true;

    const info = await timed('unpack', () => describePackage(pkg));
    if (stale()) return;

    const integrity = await timed('verify', async () => ({
      crx: pkg.crx ? await verifyCrx(pkg.crx) : null,
      packageHash: await sha256(pkg.bytes),
      zipHash: pkg.crx ? await sha256(pkg.zipBytes) : null,
    }));
    if (stale()) return;

    const analysis = analyzeManifest(info.manifest);
    const scan = await timed('scan', () => scanCode(info.zip, info.manifest, {
      onProgress: (d, t) => { if (!stale()) stepState('scan', 'active', `${d} / ${t} files`); },
    }));
    if (stale()) return;

    let iconUrl = null;
    const iconPath = pickIcon(info.manifest, 128);
    const iconEntry = iconPath && findEntry(info.zip, iconPath);
    if (iconEntry) {
      try { iconUrl = objectUrl(await extract(info.zip, iconEntry), IMAGE_TYPES[extOf(iconEntry.name)] || 'image/png'); } catch { /* no icon */ }
    }

    state = { pkg, info, integrity, analysis, scan, iconUrl, target: target || pkg.target, selected: null, openDirs: new Set(), wrap: false };
    document.title = `${info.name} · ext_aze Inspector`;
    renderLoaded();
  } catch (e) {
    if (stale()) return;
    bar.hidden = true;
    render($('#loadError'), html`
      <div class="error-box"><b>Could not open this package</b>${e?.message || String(e)}</div>
      <div class="error-actions">
        <button class="btn sm" type="button" id="retryBtn">${icon('redo')}Try again</button>
        ${target && target.store !== 'local' ? html`<a class="btn sm ghost" href="${storePageUrl(target)}" target="_blank" rel="noreferrer">Open store page ${icon('external')}</a>` : ''}
      </div>`);
    $('#retryBtn').addEventListener('click', () => load(getPkg, { title, src, target }));
  }
}

function openSource(src, { push = true } = {}) {
  const target = parseTarget(src, settings.defaultStore);
  if (!target) {
    toast('That is not a store link or a 32-letter extension ID', 'bad');
    $('#omniInput').focus();
    return;
  }
  if (push) history.replaceState(null, '', `?src=${encodeURIComponent(src)}`);
  $('#omniInput').value = src;
  load((onProgress) => fetchPackage(target, settings, onProgress), {
    title: `${storeInfo(target.store).label}`,
    src: target.id || target.slug,
    target,
  });
}

async function openFile(file) {
  if (!file) return;
  if (file.size > 512 * 1024 * 1024) { toast('That file is too large', 'bad'); return; }
  history.replaceState(null, '', location.pathname);
  $('#omniInput').value = '';
  const target = { store: 'local', key: `local:${file.name}`, id: null, slug: file.name };
  load(async () => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return { target, bytes, sourceUrl: null, ...unpackBytes(bytes) };
  }, { title: file.name, src: formatBytes(file.size), target });
}

/* ---------- empty state ---------- */

async function renderEmpty() {
  document.title = 'ext_aze Inspector';
  const recent = (await getHistory()).slice(0, 6);
  render(app, html`
    <section class="hero">
      <div>
        <h1>Look inside an extension before you install it.</h1>
        <p class="lede">Paste a store link above, or drop a package here. ext_aze unpacks it locally: nothing is uploaded anywhere.</p>
        <ul class="feature-list">
          <li><span class="n">01</span><span><b>Every permission, explained.</b> <span class="d">Plain-language notes with a risk level for each one.</span></span></li>
          <li><span class="n">02</span><span><b>Signatures checked.</b> <span class="d">CRX3 developer and store signatures are verified and the ID is derived from the key.</span></span></li>
          <li><span class="n">03</span><span><b>Source browser.</b> <span class="d">File tree, highlighted code, images and a hex view for binaries.</span></span></li>
          <li><span class="n">04</span><span><b>Code signals.</b> <span class="d">Remote endpoints, eval, obfuscation and keystroke listeners in one list.</span></span></li>
        </ul>
      </div>
      <div>
        <label class="drop" for="fileInput">
          <span data-icon="upload">${raw(ICONS.upload)}</span>
          <span><b>Drop a .crx, .zip or .xpi</b>or click to choose a file</span>
        </label>
        ${recent.length ? html`
          <div class="recent">
            <h3>Recently downloaded</h3>
            <ul>${recent.map((h) => html`<li><a href="?src=${encodeURIComponent(storePageUrl(h.target) || '')}"><b>${h.name}</b><span>${h.version} · ${timeAgo(h.at)}</span></a></li>`)}</ul>
          </div>` : ''}
      </div>
    </section>`);
}

/* ---------- loaded ---------- */

function riskWord(r) {
  return r >= 3 ? 'High access' : r === 2 ? 'Moderate access' : 'Low access';
}

function renderLoaded() {
  const { info, analysis, integrity, pkg, scan, iconUrl, target } = state;
  const m = info.manifest;
  const fileCount = info.zip.entries.filter((e) => !e.dir).length;
  const packedExt = pkg.kind === 'crx' ? 'crx' : target.store === 'firefox' ? 'xpi' : null;
  const highPerms = analysis.permissions.filter((p) => !p.optional && p.risk >= 3).length + analysis.hosts.filter((h) => !h.optional && h.risk >= 3).length;
  const sig = integrity.crx;
  const storeUrl = target.store !== 'local' ? storePageUrl(target) : null;
  const signalsHigh = scan.signals.filter((s) => s.level >= 3).length;

  render(app, html`
    <section class="pkg-head">
      ${iconUrl ? html`<img class="pkg-icon" src="${iconUrl}" alt="">` : html`<span class="pkg-icon ph">${icon('crate')}</span>`}
      <div>
        <div class="pkg-title"><h1>${info.name}</h1><span class="ver">${info.version}</span></div>
        ${info.description ? html`<p class="pkg-desc">${info.description}</p>` : ''}
        <div class="pkg-meta">
          <span class="chip">${storeInfo(target.store).short}</span>
          <span>Manifest V${m.manifest_version || '?'}</span>
          ${info.id ? html`<span class="idline"><span class="mono">${info.id}</span><button class="icon-btn" type="button" data-copy="${info.id}" aria-label="Copy ID">${icon('copy')}</button></span>` : ''}
          <span class="num">${formatBytes(pkg.bytes.length)}</span>
        </div>
      </div>
      <div class="pkg-actions">
        ${packedExt ? html`<button class="btn" type="button" data-save="packed">${icon('download')}${packedExt.toUpperCase()}</button>` : ''}
        <button class="btn solid" type="button" data-save="zip">${icon('download')}ZIP</button>
        ${storeUrl ? html`<a class="icon-btn" href="${storeUrl}" target="_blank" rel="noreferrer" title="Open store page">${icon('external')}</a>` : ''}
      </div>
    </section>

    <div class="verdict">
      <span class="v r${analysis.risk}"><span class="risk r${analysis.risk}"></span><b>${riskWord(analysis.risk)}</b>${highPerms ? ` · ${highPerms} sensitive grant${highPerms > 1 ? 's' : ''}` : ''}</span>
      ${sig ? html`<span class="v ${sig.allValid ? 'ok' : 'r3'}">${icon('shield')}<b>${sig.allValid ? 'Signatures valid' : 'Signature problem'}</b> · ${sig.proofs.length} signature${sig.proofs.length === 1 ? '' : 's'}</span>`
    : html`<span class="v">${icon('shield')}<b>Unsigned archive</b>${target.store === 'firefox' ? ' · XPI signed by Mozilla inside META-INF' : ''}</span>`}
      <span class="v">${icon('globe')}<b>${scan.endpoints.length}</b> remote host${scan.endpoints.length === 1 ? '' : 's'} in code</span>
      ${signalsHigh ? html`<span class="v r3">${icon('alert')}<b>${signalsHigh} red flag${signalsHigh > 1 ? 's' : ''}</b> in code</span>` : ''}
    </div>

    <nav class="tabs" role="tablist">
      ${[['overview', 'Overview', ''], ['files', 'Files', formatNumber(fileCount)], ['manifest', 'manifest.json', ''], ['integrity', 'Integrity', '']].map(([id, label, count]) =>
        html`<button role="tab" type="button" data-tab="${id}" aria-selected="${String(tab === id)}">${label}${count ? html` <span class="count">${count}</span>` : ''}</button>`)}
    </nav>
    <section id="tabBody"></section>`);

  app.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
    tab = b.dataset.tab;
    app.querySelectorAll('[data-tab]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    renderTab();
  }));
  renderTab();
}

function renderTab() {
  const body = $('#tabBody');
  if (tab === 'overview') renderOverview(body);
  else if (tab === 'files') renderFiles(body);
  else if (tab === 'manifest') renderManifest(body);
  else renderIntegrity(body);
}

function renderOverview(body) {
  const { info, analysis, scan, pkg } = state;
  const unpacked = info.zip.entries.reduce((n, e) => n + e.usize, 0);
  const fileCount = info.zip.entries.filter((e) => !e.dir).length;
  const showAllHosts = body.dataset.allHosts === '1';
  const endpoints = showAllHosts ? scan.endpoints : scan.endpoints.slice(0, 14);

  render(body, html`
    <div class="overview">
      <div>
        <div class="panel">
          <div class="panel-head"><h3>Permissions</h3><span class="muted">${analysis.permissions.length}</span></div>
          <ul class="plist">
            ${analysis.permissions.length ? analysis.permissions.map((p) => html`
              <li><span class="risk r${p.risk}" title="${['', 'Low', 'Medium', 'High'][p.risk]} risk"></span><span class="name">${p.name}</span><span class="desc">${p.desc}</span>${p.optional ? html`<span class="chip">optional</span>` : html`<span></span>`}</li>`)
              : html`<li><span></span><span class="none">No API permissions requested.</span></li>`}
          </ul>
        </div>
        <div class="panel">
          <div class="panel-head"><h3>Site access</h3><span class="muted">${analysis.hosts.length}</span></div>
          <ul class="plist">
            ${analysis.hosts.length ? analysis.hosts.map((h) => html`
              <li><span class="risk r${h.risk}"></span><span class="name">${h.pattern}</span><span class="desc">${h.desc}</span>${h.optional ? html`<span class="chip">optional</span>` : h.viaContentScript ? html`<span class="chip">script</span>` : html`<span></span>`}</li>`)
              : html`<li><span></span><span class="none">Cannot read or change any website data.</span></li>`}
          </ul>
        </div>
        ${analysis.contentScripts.length ? html`
          <div class="panel">
            <div class="panel-head"><h3>Content scripts</h3><span class="muted">${analysis.contentScripts.length}</span></div>
            ${analysis.contentScripts.map((cs) => html`
              <div class="cs">
                <div><span class="k">Runs on</span><span class="mono">${cs.matches.join(', ') || '—'}</span></div>
                ${cs.js.length ? html`<div><span class="k">Scripts</span>${cs.js.map((f, i) => html`${i ? ', ' : ''}<a class="mono" href="#" data-open="${f}">${f}</a>`)}</div>` : ''}
                ${cs.css.length ? html`<div><span class="k">Styles</span><span class="mono">${cs.css.join(', ')}</span></div>` : ''}
                <div><span class="k">When</span><span class="muted">${cs.runAt.replace('_', ' ')}${cs.allFrames ? ' · all frames' : ''}${cs.world === 'MAIN' ? ' · main world' : ''}</span></div>
              </div>`)}
          </div>` : ''}
      </div>

      <aside>
        <div class="panel">
          <h3>Package</h3>
          <dl class="facts">
            <dt>Version</dt><dd class="mono">${info.version}</dd>
            <dt>Format</dt><dd>${pkg.crx ? pkg.crx.kind.toUpperCase() : state.target.store === 'firefox' ? 'XPI (ZIP)' : 'ZIP'}</dd>
            <dt>Packed size</dt><dd class="num">${formatBytes(pkg.bytes.length)}</dd>
            <dt>Unpacked</dt><dd class="num">${formatBytes(unpacked)}</dd>
            <dt>Files</dt><dd class="num">${formatNumber(fileCount)}</dd>
            <dt>JavaScript</dt><dd class="num">${formatNumber(scan.jsLines)} lines${scan.minified ? ` · ${scan.minified} minified` : ''}</dd>
            <dt>Background</dt><dd>${analysis.background}</dd>
            ${analysis.minimumVersion ? html`<dt>Min. browser</dt><dd class="mono">${analysis.minimumVersion}</dd>` : ''}
            <dt>Languages</dt><dd>${info.locales.length || '—'}</dd>
            ${analysis.warCount ? html`<dt>Web-exposed files</dt><dd class="num">${analysis.warCount}</dd>` : ''}
            ${analysis.externallyConnectable.length ? html`<dt>Talks to pages</dt><dd class="mono">${analysis.externallyConnectable.join(', ')}</dd>` : ''}
            ${analysis.homepage ? html`<dt>Homepage</dt><dd><a href="${analysis.homepage}" target="_blank" rel="noreferrer">${analysis.homepage.replace(/^https?:\/\//, '')}</a></dd>` : ''}
            ${analysis.updateUrl ? html`<dt>Update URL</dt><dd class="mono">${analysis.updateUrl}</dd>` : ''}
          </dl>
        </div>
        <div class="panel">
          <div class="panel-head"><h3>Code signals</h3><span class="muted">${scan.scanned} files scanned${scan.truncated ? ' (partial)' : ''}</span></div>
          ${scan.signals.length ? html`<ul class="signals">${scan.signals.map((s) => html`
            <li><div class="top-line"><span class="risk r${s.level}"></span>${s.label}</div>
            <div class="sig-files">${s.files.map((f, i) => html`${i ? ', ' : ''}<a data-open="${f}">${f}</a>`)}</div></li>`)}</ul>`
          : html`<p class="note">Nothing unusual: no eval, dynamic code, obfuscation or keystroke listeners found.</p>`}
        </div>
        <div class="panel">
          <div class="panel-head"><h3>Remote hosts in code</h3><span class="muted">${scan.endpoints.length}</span></div>
          ${scan.endpoints.length ? html`
            <ul class="endpoints">${endpoints.map((e) => html`<li title="${e.files.join('\n')}"><span class="mono">${e.host}</span><span class="c">${e.count}×</span></li>`)}</ul>
            ${scan.endpoints.length > endpoints.length ? html`<button class="btn ghost sm more" type="button" id="moreHosts">Show all ${scan.endpoints.length}</button>` : ''}`
          : html`<p class="note">No hard-coded URLs found.</p>`}
        </div>
      </aside>
    </div>`);

  $('#moreHosts', body)?.addEventListener('click', () => { body.dataset.allHosts = '1'; renderOverview(body); });
}

/* ---------- files ---------- */

function buildTree(entries) {
  const root = { name: '', path: '', dirs: new Map(), files: [] };
  for (const e of entries) {
    const parts = e.name.split('/').filter(Boolean);
    if (!parts.length) continue;
    let node = root;
    const last = e.dir ? parts.length : parts.length - 1;
    for (let i = 0; i < last; i++) {
      const p = parts[i];
      if (!node.dirs.has(p)) node.dirs.set(p, { name: p, path: parts.slice(0, i + 1).join('/') + '/', dirs: new Map(), files: [] });
      node = node.dirs.get(p);
    }
    if (!e.dir) node.files.push(e);
  }
  return root;
}

function treeHtml(node, depth) {
  const dirs = [...node.dirs.values()].sort((a, b) => a.name.localeCompare(b.name));
  const files = node.files.slice().sort((a, b) => a.name.localeCompare(b.name));
  const pad = (d) => `padding-left:${8 + d * 14}px`;
  return html`<ul>
    ${dirs.map((d) => {
      const open = state.openDirs.has(d.path);
      return html`<li><div class="node dir ${open ? 'open' : ''}" data-dir="${d.path}" style="${pad(depth)}"><span class="tw">${icon('chevron')}</span><span class="ic">${icon('folder')}</span><span class="nm">${d.name}</span></div>
        ${open ? treeHtml(d, depth + 1) : ''}</li>`;
    })}
    ${files.map((f) => html`<li><div class="node ${state.selected === f.name ? 'sel' : ''}" data-file="${f.name}" style="${pad(depth)}"><span class="tw"></span><span class="ic">${icon('file')}</span><span class="nm">${f.name.split('/').pop()}</span><span class="sz">${formatBytes(f.usize)}</span></div></li>`)}
  </ul>`;
}

function paintTree() {
  const el = $('#tree');
  if (!el) return;
  const q = ($('#treeFilter')?.value || '').trim().toLowerCase();
  const entries = state.info.zip.entries;
  if (q) {
    const hits = entries.filter((e) => !e.dir && e.name.toLowerCase().includes(q)).slice(0, 400);
    render(el, hits.length ? html`<ul>${hits.map((f) => html`<li><div class="node ${state.selected === f.name ? 'sel' : ''}" data-file="${f.name}" style="padding-left:8px"><span class="ic">${icon('file')}</span><span class="nm" title="${f.name}">${f.name}</span><span class="sz">${formatBytes(f.usize)}</span></div></li>`)}</ul>`
      : html`<div class="hint">No files match “${q}”.</div>`);
    return;
  }
  render(el, treeHtml(state.tree, 0));
}

function renderFiles(body) {
  if (!state.tree) {
    state.tree = buildTree(state.info.zip.entries);
    // Open the top level folders by default.
    for (const d of state.tree.dirs.values()) if (d.name !== '_locales' && d.name !== '_metadata') state.openDirs.add(d.path);
  }
  render(body, html`
    <div class="files">
      <div class="tree-pane">
        <div class="tree-tools"><input class="field" id="treeFilter" type="search" placeholder="Filter files" autocomplete="off"></div>
        <div class="tree" id="tree"></div>
      </div>
      <div class="viewer" id="viewer"><div class="viewer-empty">Select a file to view it</div></div>
    </div>`);
  paintTree();
  $('#treeFilter').addEventListener('input', paintTree);
  $('#tree').addEventListener('click', (e) => {
    const node = e.target.closest('.node');
    if (!node) return;
    if (node.dataset.dir) {
      const p = node.dataset.dir;
      if (state.openDirs.has(p)) state.openDirs.delete(p); else state.openDirs.add(p);
      paintTree();
    } else {
      openFileView(node.dataset.file);
    }
  });
  const pick = state.selected || (findEntry(state.info.zip, 'manifest.json')?.name);
  if (pick) openFileView(pick);
}

async function openFileView(name) {
  const entry = findEntry(state.info.zip, name);
  const viewer = $('#viewer');
  if (!entry || !viewer) return;
  state.selected = entry.name;
  for (const n of document.querySelectorAll('#tree .node')) n.classList.toggle('sel', n.dataset.file === entry.name);
  // Make sure the parents are open when jumping from elsewhere.
  const parts = entry.name.split('/');
  let changed = false;
  for (let i = 1; i < parts.length; i++) {
    const p = parts.slice(0, i).join('/') + '/';
    if (!state.openDirs.has(p)) { state.openDirs.add(p); changed = true; }
  }
  if (changed && !$('#treeFilter')?.value) paintTree();

  let bytes;
  try {
    bytes = await extract(state.info.zip, entry);
  } catch (e) {
    render(viewer, html`<div class="viewer-empty">${e.message}</div>`);
    return;
  }
  if (state.selected !== entry.name) return;

  const ext = extOf(entry.name);
  const dir = entry.name.includes('/') ? entry.name.slice(0, entry.name.lastIndexOf('/') + 1) : '';
  const isImage = Boolean(IMAGE_TYPES[ext]);
  const isText = !isImage && (TEXT_EXT.test(entry.name) || looksText(bytes)) && looksText(bytes);
  render(viewer, html`
    <div class="viewer-head">
      <span class="path" title="${entry.name}"><bdi>${dir}<b>${entry.name.slice(dir.length)}</b></bdi></span>
      <span class="sz">${formatBytes(entry.usize)}${entry.method === 8 ? ` · ${formatBytes(entry.csize)} packed` : ''}</span>
      ${isText ? html`
        <button class="icon-btn" type="button" id="wrapBtn" aria-pressed="${String(state.wrap)}" title="Wrap lines">${icon('wrap')}</button>
        <button class="icon-btn" type="button" id="copyFile" title="Copy contents">${icon('copy')}</button>` : ''}
      <button class="icon-btn" type="button" id="saveFile" title="Download this file">${icon('download')}</button>
    </div>
    <div class="viewer-body" id="viewerBody"></div>`);

  const vb = $('#viewerBody');
  if (isImage) {
    const url = objectUrl(bytes, IMAGE_TYPES[ext]);
    render(vb, html`<div class="image-view"><div><img id="imgPrev" src="${url}" alt="${entry.name}"><div class="dim" id="imgDim"></div></div></div>`);
    $('#imgPrev').addEventListener('load', (e) => { $('#imgDim').textContent = `${e.target.naturalWidth} × ${e.target.naturalHeight}`; });
  } else if (isText) {
    const text = new TextDecoder().decode(bytes);
    renderCode(vb, text, languageFor(entry.name));
    $('#wrapBtn').addEventListener('click', (e) => {
      state.wrap = !state.wrap;
      state.wrapTouched = true;
      e.currentTarget.setAttribute('aria-pressed', String(state.wrap));
      $('.code', vb)?.classList.toggle('wrap', state.wrap);
    });
    $('#copyFile').addEventListener('click', () => copy(text, 'File copied'));
  } else {
    render(vb, html`<div class="binary-note">Binary file. First ${Math.min(bytes.length, 1024)} bytes:</div><pre class="hex">${raw(hexDump(bytes.subarray(0, 1024)))}</pre>`);
  }
  $('#saveFile').addEventListener('click', async () => {
    try {
      if (await saveBytes(bytes, entry.name.split('/').pop(), 'application/octet-stream')) toast('Saved');
    } catch (e) { toast(e.message || 'Could not save', 'bad'); }
  });
}

const LINE_LIMIT = 4000;

function renderCode(container, text, lang, all = false) {
  const lines = highlightLines(text, lang);
  const longLine = lines.length < 50 && text.length > 20_000;
  if (longLine && !state.wrapTouched) state.wrap = true;
  const shown = all ? lines : lines.slice(0, LINE_LIMIT);
  let out = `<div class="code${state.wrap ? ' wrap' : ''}">`;
  for (let i = 0; i < shown.length; i++) out += `<div class="l" data-n="${i + 1}"><span>${shown[i] || ' '}</span></div>`;
  out += '</div>';
  if (shown.length < lines.length) {
    out += `<div class="truncated"><span>Showing ${formatNumber(shown.length)} of ${formatNumber(lines.length)} lines</span><button class="btn sm" type="button" id="showAll">Show all</button></div>`;
  }
  container.innerHTML = out;
  $('#wrapBtn')?.setAttribute('aria-pressed', String(state.wrap));
  $('#showAll', container)?.addEventListener('click', () => renderCode(container, text, lang, true));
}

function hexDump(bytes) {
  const esc = (c) => (c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '&' ? '&amp;' : c);
  let out = '';
  for (let i = 0; i < bytes.length; i += 16) {
    const row = bytes.subarray(i, i + 16);
    const hex = [...row].map((b) => b.toString(16).padStart(2, '0')).join(' ').padEnd(47, ' ');
    const asc = [...row].map((b) => (b >= 32 && b < 127 ? esc(String.fromCharCode(b)) : '.')).join('');
    out += `<span class="off">${i.toString(16).padStart(8, '0')}</span>  ${hex}  <span class="asc">${asc}</span>\n`;
  }
  return out;
}

/* ---------- manifest + integrity ---------- */

function renderManifest(body) {
  const text = JSON.stringify(state.info.manifest, null, 2);
  render(body, html`
    <div class="manifest-wrap">
      <div class="viewer-head"><span class="path"><b>manifest.json</b></span><span class="sz">${formatBytes(text.length)}</span>
        <button class="icon-btn" type="button" id="copyManifest" title="Copy">${icon('copy')}</button></div>
      <div id="manifestCode"></div>
    </div>`);
  const wrapWas = state.wrap;
  state.wrap = true;
  renderCode($('#manifestCode'), text, 'json', true);
  state.wrap = wrapWas;
  $('#copyManifest').addEventListener('click', () => copy(text, 'Manifest copied'));
}

function renderIntegrity(body) {
  const { pkg, integrity, info, target } = state;
  const crx = pkg.crx;
  const sig = integrity.crx;
  const requested = target.id;
  const idMatch = requested && sig?.id ? requested === sig.id : null;
  const ALGO = { 'rsa-sha256': 'RSA · SHA-256', 'ecdsa-sha256': 'ECDSA P-256 · SHA-256', 'rsa-sha1': 'RSA · SHA-1' };

  render(body, html`
    <div class="integrity">
      <div>
        <div class="panel">
          <h3>Package</h3>
          <dl class="facts">
            <dt>Container</dt><dd>${crx ? `CRX version ${crx.version}` : target.store === 'firefox' ? 'XPI (ZIP archive)' : 'ZIP archive'}</dd>
            ${crx ? html`<dt>Header size</dt><dd class="num">${formatNumber(crx.headerSize)} bytes</dd><dt>Archive starts at</dt><dd class="mono">0x${crx.zipOffset.toString(16)}</dd>` : ''}
            <dt>Package SHA-256</dt><dd class="mono">${integrity.packageHash}</dd>
            ${integrity.zipHash ? html`<dt>Archive SHA-256</dt><dd class="mono">${integrity.zipHash}</dd>` : ''}
            ${sig?.id ? html`<dt>ID from signature</dt><dd class="mono">${sig.id}</dd>` : ''}
            ${requested ? html`<dt>Requested ID</dt><dd class="mono">${requested}</dd>` : ''}
            ${idMatch !== null ? html`<dt>ID match</dt><dd>${idMatch ? html`<span class="chip ok">match</span>` : html`<span class="chip bad">different</span>`}</dd>` : ''}
            ${pkg.sourceUrl ? html`<dt>Served from</dt><dd class="mono">${new URL(pkg.sourceUrl).host}</dd>` : ''}
          </dl>
        </div>
      </div>
      <div>
        <div class="panel">
          <h3>Signatures</h3>
          ${sig ? html`
            <ul class="sig">${sig.proofs.map((p) => html`
              <li><span>${p.role === 'developer' ? 'Developer key' : 'Store / publisher key'} <span class="muted">· ${ALGO[p.algo] || p.algo}</span></span>
                ${p.valid ? html`<span class="chip ok">valid</span>` : html`<span class="chip bad">invalid</span>`}
                <span class="sub">key ${p.keyId || '—'}${p.error ? ` · ${p.error}` : ''}</span></li>`)}</ul>
            <p class="note" style="margin-top:12px">${sig.developerKeyPresent
              ? 'The developer key hashes to the extension ID, so this package really belongs to that ID. Store signatures show it came through the official store.'
              : 'No signature matches the extension ID. Chrome would refuse to install this package.'}</p>`
          : html`<p class="note">${target.store === 'firefox'
            ? 'Firefox add-ons are plain ZIP archives. Mozilla’s signature lives inside META-INF/ and is checked by Firefox at install time.'
            : 'This is a plain archive with no CRX header, so there are no signatures to verify.'}</p>`}
          ${info.zip.entries.some((e) => e.name === '_metadata/verified_contents.json') ? html`<p class="note">Contains <span class="mono">_metadata/verified_contents.json</span>: per-file hashes signed by the store.</p>` : ''}
        </div>
      </div>
    </div>`);
}

/* ---------- actions ---------- */

app.addEventListener('click', async (e) => {
  const copyBtn = e.target.closest('[data-copy]');
  if (copyBtn) { copy(copyBtn.dataset.copy); return; }

  const open = e.target.closest('[data-open]');
  if (open && state) {
    e.preventDefault();
    state.selected = findEntry(state.info.zip, open.dataset.open)?.name || null;
    tab = 'files';
    app.querySelectorAll('[data-tab]').forEach((x) => x.setAttribute('aria-selected', String(x.dataset.tab === 'files')));
    renderTab();
    return;
  }

  const save = e.target.closest('[data-save]');
  if (save && state) {
    const { pkg, info, target } = state;
    const packed = save.dataset.save === 'packed';
    const ext = packed ? (pkg.kind === 'crx' ? 'crx' : 'xpi') : 'zip';
    const vars = { name: info.name, version: info.version, id: info.id || target.slug || '', store: target.store };
    try {
      const ok = await saveBytes(packed ? pkg.bytes : pkg.zipBytes, buildFilename(settings, vars, ext), packed ? 'application/octet-stream' : 'application/zip');
      if (!ok) return;
      toast(`Saved ${ext.toUpperCase()}`);
      if (target.store !== 'local') {
        await addHistory({ key: target.key, target, format: packed ? 'crx' : 'zip', name: info.name, version: info.version, id: info.id, store: target.store, size: pkg.bytes.length });
      }
    } catch (err) {
      toast(err.message || 'Could not save', 'bad');
    }
  }
});

/* ---------- boot ---------- */

function syncThemeIcon() {
  const btn = $('#themeBtn');
  const dark = effectiveTheme() === 'dark';
  btn.innerHTML = `<span data-icon="${dark ? 'sun' : 'moon'}">${ICONS[dark ? 'sun' : 'moon']}</span>`;
  btn.title = dark ? 'Switch to light theme' : 'Switch to dark theme';
}

function setupDrop() {
  const zone = $('#dropzone');
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; depth++; zone.hidden = false; });
  window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) zone.hidden = true; });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    zone.hidden = true;
    openFile(e.dataTransfer.files[0]);
  });
}

async function boot() {
  hydrateIcons();
  settings = await getSettings();
  await initTheme(syncThemeIcon);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync') for (const [k, v] of Object.entries(changes)) settings[k] = v.newValue;
  });

  $('#themeBtn').addEventListener('click', () => toggleTheme().then(syncThemeIcon));
  $('#omni').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('#omniInput').value.trim();
    if (v) openSource(v);
  });
  $('#fileInput').addEventListener('change', (e) => { openFile(e.target.files[0]); e.target.value = ''; });
  document.addEventListener('keydown', (e) => {
    if ((e.key === 'l' && (e.ctrlKey || e.metaKey) && e.shiftKey) || (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName))) {
      e.preventDefault();
      $('#omniInput').focus();
      $('#omniInput').select();
    }
  });
  setupDrop();

  const src = new URLSearchParams(location.search).get('src');
  if (src) openSource(src, { push: false });
  else renderEmpty();
}

boot();

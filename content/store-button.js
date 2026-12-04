// Floating download bar on store listing pages. Lives in a closed shadow root
// so store styles cannot leak in and ours cannot leak out.

(async () => {
  if (window.top !== window || window.__extAzeBar) return;
  window.__extAzeBar = true;

  let stores, icons;
  try {
    [stores, icons] = await Promise.all([
      import(chrome.runtime.getURL('lib/stores.js')),
      import(chrome.runtime.getURL('lib/icons.js')),
    ]);
  } catch {
    return; // extension reloaded or modules blocked
  }
  const { parseTarget, storeInfo } = stores;
  const { ICONS } = icons;

  const DEFAULTS = { storeButton: true, theme: 'system', defaultStore: 'chrome' };
  let settings = { ...DEFAULTS };
  try { settings = { ...DEFAULTS, ...(await chrome.storage.sync.get(DEFAULTS)) }; } catch { /* context gone */ }

  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;z-index:2147483646;right:20px;bottom:20px;';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
<style>
:host{all:initial}
.bar{--bg:#fbfaf7;--ink:#191816;--muted:#6f6b63;--line:#dedad1;--hover:#f0eee8;--accent:#c8471b;--ok:#2f7d4f;--bad:#c2372f;
  display:flex;align-items:center;gap:2px;padding:4px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink);
  font:500 12.5px/1 ui-sans-serif,-apple-system,"Segoe UI",system-ui,Roboto,sans-serif;letter-spacing:.005em;
  box-shadow:0 1px 0 rgba(0,0,0,.03),0 8px 24px -12px rgba(0,0,0,.25);transition:opacity .18s,transform .18s;}
.bar.dark{--bg:#1c1b19;--ink:#edebe6;--muted:#97928a;--line:#34322e;--hover:#272623;--accent:#f0794a;--ok:#5fbf86;--bad:#ef6b5f;
  box-shadow:0 8px 24px -12px rgba(0,0,0,.7);}
.bar[hidden]{display:none}
.mark{display:flex;align-items:center;gap:6px;padding:0 8px 0 6px;height:28px;color:var(--ink);font-weight:650;letter-spacing:-.01em}
.mark svg{width:16px;height:16px}
.div{width:1px;height:18px;background:var(--line);margin:0 2px}
button{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:5px;cursor:pointer;color:var(--ink);font:inherit;white-space:nowrap}
button:hover{background:var(--hover)}
button:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
button svg{width:15px;height:15px}
button.primary{background:var(--ink);color:var(--bg)}
button.primary:hover{opacity:.88;background:var(--ink)}
button.icon{padding:0;width:26px;justify-content:center;color:var(--muted)}
button[disabled]{opacity:.45;pointer-events:none}
.status{display:none;align-items:center;gap:8px;padding:0 10px;height:28px;color:var(--muted);font-variant-numeric:tabular-nums;min-width:150px}
.status.show{display:flex}
.status .track{flex:1;height:2px;background:var(--line);border-radius:2px;overflow:hidden;min-width:48px}
.status .fill{height:100%;width:0;background:var(--accent);transition:width .15s}
.status.indet .fill{width:30%;animation:slide 1s infinite ease-in-out}
.status.ok{color:var(--ok)} .status.bad{color:var(--bad)}
.status.ok .track,.status.bad .track{display:none}
@keyframes slide{0%{transform:translateX(-100%)}100%{transform:translateX(340%)}}
@media (prefers-reduced-motion:reduce){.status.indet .fill{animation:none;width:100%;opacity:.5}}
</style>
<div class="bar" hidden part="bar">
  <span class="mark">${ICONS.crate}ext_aze</span>
  <span class="div"></span>
  <span class="actions">
    <button class="primary" data-fmt="zip" title="Download as ZIP">${ICONS.download}<span>ZIP</span></button>
    <button data-fmt="crx" title="Download the packed file">${ICONS.download}<span class="packed">CRX</span></button>
    <button data-act="inspect" title="Look inside before installing">${ICONS.inspect}<span>Inspect</span></button>
  </span>
  <span class="status"><span class="text"></span><span class="track"><span class="fill"></span></span></span>
  <button class="icon" data-act="hide" title="Hide on this page">${ICONS.close}</button>
</div>`;

  const bar = root.querySelector('.bar');
  const actions = root.querySelector('.actions');
  const status = root.querySelector('.status');
  const statusText = status.querySelector('.text');
  const fill = status.querySelector('.fill');
  let current = null;
  let busy = false;
  let dismissedKey = null;
  let resetTimer = null;

  const fmtBytes = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

  function applyTheme() {
    const dark = settings.theme === 'dark' || (settings.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    bar.classList.toggle('dark', dark);
  }

  function showStatus(text, { tone = '', pct = null } = {}) {
    clearTimeout(resetTimer);
    actions.style.display = 'none';
    status.className = `status show ${tone} ${pct == null && !tone ? 'indet' : ''}`;
    statusText.textContent = text;
    fill.style.width = pct == null ? '' : `${Math.round(pct * 100)}%`;
  }

  function resetStatus(delay) {
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => {
      busy = false;
      status.className = 'status';
      actions.style.display = '';
    }, delay);
  }

  function update() {
    if (!document.body) return;
    if (!host.isConnected) document.documentElement.appendChild(host);
    const t = settings.storeButton ? parseTarget(location.href, settings.defaultStore) : null;
    current = t;
    const visible = Boolean(t) && t.key !== dismissedKey;
    bar.hidden = !visible;
    if (t) {
      root.querySelector('.packed').textContent = storeInfo(t.store).packed.toUpperCase();
    }
  }

  root.addEventListener('click', async (e) => {
    const btn = e.target.closest('button');
    if (!btn || !current) return;
    if (btn.dataset.act === 'hide') {
      dismissedKey = current.key;
      update();
      return;
    }
    if (btn.dataset.act === 'inspect') {
      chrome.runtime.sendMessage({ type: 'inspect', src: location.href }).catch(() => showStatus('Reload the page to use ext_aze', { tone: 'bad' }));
      return;
    }
    if (busy) return;
    busy = true;
    showStatus('Contacting store…');
    try {
      const res = await chrome.runtime.sendMessage({ type: 'download', target: current, input: location.href, format: btn.dataset.fmt });
      if (res?.ok) {
        showStatus(res.cancelled ? 'Cancelled' : `Saved · ${fmtBytes(res.meta.size)}`, { tone: res.cancelled ? '' : 'ok' });
      } else {
        showStatus(res?.error?.message || 'Download failed', { tone: 'bad' });
      }
    } catch {
      showStatus('ext_aze was updated. Reload this page.', { tone: 'bad' });
    }
    resetStatus(status.classList.contains('bad') ? 6000 : 2600);
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'progress') {
      busy = true;
      if (msg.phase === 'resolve') showStatus('Contacting store…');
      else if (msg.phase === 'download') {
        const pct = msg.total ? msg.loaded / msg.total : null;
        showStatus(msg.total ? `${Math.round(pct * 100)}%` : fmtBytes(msg.loaded || 0), { pct });
      } else if (msg.phase === 'process') showStatus('Packing…');
      else if (msg.phase === 'save') { showStatus('Saved', { tone: 'ok' }); resetStatus(2600); }
    } else if (msg?.type === 'toast') {
      bar.hidden = false;
      showStatus(msg.text, { tone: msg.tone === 'bad' ? 'bad' : '' });
      resetStatus(5000);
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    for (const k of Object.keys(DEFAULTS)) if (changes[k]) settings[k] = changes[k].newValue;
    applyTheme();
    update();
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

  // Store pages are single-page apps: watch for URL changes.
  let lastHref = '';
  const tick = () => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      update();
    }
  };
  applyTheme();
  tick();
  setInterval(tick, 700);
})();

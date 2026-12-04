// Background (service worker on Chromium, event page on Firefox): routes download
// requests, owns context menus and history.

import { parseTarget, normalizeTarget, STORE_LINK_PATTERNS } from './lib/stores.js';
import { getSettings, addHistory } from './lib/settings.js';
import { withTimeout, errorInfo } from './lib/net.js';
import { buildDownload, revokeUrl } from './lib/builder.js';

// Firefox runs the background as a document, which can create blob URLs itself.
// Chromium service workers cannot, so they delegate to an offscreen document.
const INLINE = typeof document !== 'undefined' && typeof URL.createObjectURL === 'function';

const OFFSCREEN_URL = 'offscreen/offscreen.html';
const BUILD_TIMEOUT = 4 * 60 * 1000;

let creatingOffscreen = null;
const jobs = new Map(); // jobId -> { tabId }
const blobByDownload = new Map(); // downloadId -> blob url

async function ensureOffscreen() {
  const url = chrome.runtime.getURL(OFFSCREEN_URL);
  const existing = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
  if (existing.length) return;
  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen
      .createDocument({ url: OFFSCREEN_URL, reasons: ['BLOBS'], justification: 'Create CRX/ZIP files for download.' })
      .catch((e) => {
        // A concurrent call may have won the race.
        if (!String(e?.message).includes('single offscreen')) throw e;
      })
      .finally(() => { creatingOffscreen = null; });
  }
  await creatingOffscreen;
}

function relayToTab(jobId, msg) {
  const job = jobs.get(jobId);
  if (job?.tabId != null) chrome.tabs.sendMessage(job.tabId, msg).catch(() => {});
}

async function build(job) {
  if (INLINE) {
    const progress = (p) => {
      const m = { type: 'progress', jobId: job.jobId, ...p };
      chrome.runtime.sendMessage(m).catch(() => {});
      relayToTab(job.jobId, m);
    };
    try {
      return { ok: true, ...(await buildDownload(job, progress)) };
    } catch (e) {
      return { ok: false, error: errorInfo(e) };
    }
  }
  await ensureOffscreen();
  return chrome.runtime.sendMessage({ to: 'offscreen', type: 'build', ...job });
}

function revoke(url) {
  if (INLINE) revokeUrl(url);
  else chrome.runtime.sendMessage({ to: 'offscreen', type: 'revoke', url }).catch(() => {});
}

async function startDownload(url, filename, saveAs) {
  try {
    return await chrome.downloads.download({ url, filename, saveAs, conflictAction: 'uniquify' });
  } catch (e) {
    // Some characters still upset the downloads API; retry with a plain name.
    if (/filename/i.test(String(e?.message))) {
      const ext = filename.split('.').pop();
      return chrome.downloads.download({ url, filename: `extension-${Date.now()}.${ext}`, saveAs, conflictAction: 'uniquify' });
    }
    throw e;
  }
}

async function runDownload({ input, target, format, jobId, tabId }) {
  const settings = await getSettings();
  const t = normalizeTarget(target) || parseTarget(input, settings.defaultStore);
  if (!t) throw Object.assign(new Error('That does not look like a store link or a 32-letter extension ID.'), { code: 'input' });
  const fmt = ['crx', 'zip', 'both'].includes(format) ? format : settings.format;
  const id = jobId || crypto.randomUUID();
  jobs.set(id, { tabId });

  try {
    const res = await withTimeout(
      build({ jobId: id, target: t, format: fmt, settings }),
      BUILD_TIMEOUT,
      'Building the package took too long.',
    );
    if (!res) throw new Error('The download worker did not answer. Try again.');
    if (!res.ok) throw Object.assign(new Error(res.error.message), res.error);

    relayToTab(id, { type: 'progress', jobId: id, phase: 'save' });
    const saved = [];
    for (const item of res.items) {
      try {
        const downloadId = await startDownload(item.url, item.filename, settings.saveAs);
        if (downloadId != null) blobByDownload.set(downloadId, item.url);
        saved.push(item.filename);
      } catch (e) {
        revoke(item.url);
        // The user closing a "Save as" dialog is not an error worth shouting about.
        if (/cancel/i.test(String(e?.message))) continue;
        throw e;
      }
    }
    if (!saved.length) return { ok: true, cancelled: true, meta: res.meta };

    await addHistory({
      key: t.key,
      target: t,
      format: fmt,
      name: res.meta.name,
      version: res.meta.version,
      id: res.meta.id,
      store: t.store,
      size: res.meta.size,
      files: saved,
    });
    return { ok: true, meta: res.meta, files: saved };
  } finally {
    jobs.delete(id);
  }
}

function openInspector(src) {
  const url = chrome.runtime.getURL(`inspector/inspector.html${src ? `?src=${encodeURIComponent(src)}` : ''}`);
  return chrome.tabs.create({ url });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.to === 'offscreen') return false;

  if (msg.type === 'progress') {
    relayToTab(msg.jobId, msg);
    return false;
  }

  if (msg.type === 'download') {
    const tabId = sender.tab?.id ?? null;
    runDownload({ ...msg, tabId }).then(
      (r) => sendResponse(r),
      (e) => sendResponse({ ok: false, error: errorInfo(e) }),
    );
    return true;
  }

  if (msg.type === 'inspect') {
    openInspector(msg.src || '').then(() => sendResponse({ ok: true }), (e) => sendResponse({ ok: false, error: errorInfo(e) }));
    return true;
  }

  return false;
});

chrome.downloads.onChanged.addListener((delta) => {
  const state = delta.state?.current;
  if (state !== 'complete' && state !== 'interrupted') return;
  const url = blobByDownload.get(delta.id);
  if (!url) return;
  blobByDownload.delete(delta.id);
  revoke(url);
});

const MENU = [
  { id: 'page:zip', title: 'Download this extension as ZIP', contexts: ['page'], documentUrlPatterns: STORE_LINK_PATTERNS },
  { id: 'page:crx', title: 'Download this extension as CRX', contexts: ['page'], documentUrlPatterns: STORE_LINK_PATTERNS },
  { id: 'page:inspect', title: 'Inspect this extension', contexts: ['page'], documentUrlPatterns: STORE_LINK_PATTERNS },
  { id: 'link:zip', title: 'Download linked extension as ZIP', contexts: ['link'], targetUrlPatterns: STORE_LINK_PATTERNS },
  { id: 'link:crx', title: 'Download linked extension as CRX', contexts: ['link'], targetUrlPatterns: STORE_LINK_PATTERNS },
  { id: 'link:inspect', title: 'Inspect linked extension', contexts: ['link'], targetUrlPatterns: STORE_LINK_PATTERNS },
];

async function setupMenus() {
  await chrome.contextMenus.removeAll();
  for (const item of MENU) chrome.contextMenus.create(item, () => void chrome.runtime.lastError);
}

chrome.runtime.onInstalled.addListener(() => { setupMenus(); });

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const [where, action] = String(info.menuItemId).split(':');
  const src = where === 'link' ? info.linkUrl : info.pageUrl;
  const settings = await getSettings();
  if (!parseTarget(src, settings.defaultStore)) {
    if (tab?.id != null) chrome.tabs.sendMessage(tab.id, { type: 'toast', text: 'This page is not an extension listing.' }).catch(() => {});
    return;
  }
  if (action === 'inspect') {
    openInspector(src);
    return;
  }
  const jobId = crypto.randomUUID();
  runDownload({ input: src, format: action, jobId, tabId: tab?.id ?? null }).catch((e) => {
    if (tab?.id != null) chrome.tabs.sendMessage(tab.id, { type: 'toast', text: errorInfo(e).message, tone: 'bad' }).catch(() => {});
  });
});

// User settings (synced) and download history (local).

export const DEFAULTS = Object.freeze({
  theme: 'system', // system | light | dark
  format: 'zip', // zip | crx
  // Where bare IDs are looked up: Edge users most likely mean Edge Add-ons.
  defaultStore: /\bEdg\//.test(globalThis.navigator?.userAgent || '') ? 'edge' : 'chrome',
  template: '{name}-{version}',
  folder: '',
  saveAs: false,
  storeButton: true,
  prodVersion: '',
});

export async function getSettings() {
  try {
    const s = await chrome.storage.sync.get(DEFAULTS);
    return { ...DEFAULTS, ...s };
  } catch {
    return { ...DEFAULTS };
  }
}

export async function setSettings(patch) {
  await chrome.storage.sync.set(patch);
  if ('theme' in patch) {
    try { localStorage.setItem('ext_aze.theme', patch.theme); } catch { /* not available in workers */ }
  }
}

const HISTORY_KEY = 'history';
const HISTORY_MAX = 200;

export async function getHistory() {
  const { [HISTORY_KEY]: list = [] } = await chrome.storage.local.get(HISTORY_KEY);
  return Array.isArray(list) ? list : [];
}

export async function addHistory(entry) {
  const list = await getHistory();
  const item = { ...entry, at: entry.at || Date.now() };
  // Keep one row per item+format; newest first.
  const next = [item, ...list.filter((h) => !(h.key === item.key && h.format === item.format))].slice(0, HISTORY_MAX);
  await chrome.storage.local.set({ [HISTORY_KEY]: next });
}

export async function removeHistory(at) {
  const list = await getHistory();
  await chrome.storage.local.set({ [HISTORY_KEY]: list.filter((h) => h.at !== at) });
}

export async function clearHistory() {
  await chrome.storage.local.set({ [HISTORY_KEY]: [] });
}

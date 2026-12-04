// Store detection and package URL building for Chrome, Edge, Opera and Firefox.

export const ID_RE = /^[a-p]{32}$/;

export const STORES = {
  chrome: { label: 'Chrome Web Store', short: 'Chrome', packed: 'crx' },
  edge: { label: 'Edge Add-ons', short: 'Edge', packed: 'crx' },
  opera: { label: 'Opera Add-ons', short: 'Opera', packed: 'crx' },
  firefox: { label: 'Firefox Add-ons', short: 'Firefox', packed: 'xpi' },
  local: { label: 'Local file', short: 'File', packed: 'crx' },
};

// Patterns used by context menus and the content script.
export const STORE_LINK_PATTERNS = [
  'https://chromewebstore.google.com/detail/*',
  'https://chrome.google.com/webstore/detail/*',
  'https://microsoftedge.microsoft.com/addons/detail/*',
  'https://addons.opera.com/*',
  'https://addons.mozilla.org/*',
];

export function storeInfo(store) {
  return STORES[store] || STORES.chrome;
}

function make(store, { id = null, slug = null } = {}) {
  return { store, id, slug, key: `${store}:${id || slug}` };
}

function lastPathId(path) {
  const m = path.match(/\/([a-p]{32})(?:[/?#]|$)/);
  return m ? m[1] : null;
}

/**
 * Turn a store URL or a bare extension ID into a target descriptor.
 * Returns null when the input is not recognised.
 */
export function parseTarget(input, defaultStore = 'chrome') {
  const raw = String(input || '').trim();
  if (!raw) return null;
  if (ID_RE.test(raw)) return make(defaultStore === 'edge' ? 'edge' : 'chrome', { id: raw });

  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  let path;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    path = url.pathname;
  }

  if (host === 'chromewebstore.google.com' || (host === 'chrome.google.com' && path.startsWith('/webstore'))) {
    const id = lastPathId(path);
    return id ? make('chrome', { id }) : null;
  }
  if (host === 'microsoftedge.microsoft.com' && path.startsWith('/addons')) {
    const id = lastPathId(path);
    return id ? make('edge', { id }) : null;
  }
  if (host === 'addons.opera.com') {
    const m = path.match(/\/extensions\/details\/([^/]+)/);
    return m ? make('opera', { slug: m[1] }) : null;
  }
  if (host === 'addons.mozilla.org') {
    const m = path.match(/\/addon\/([^/]+)/);
    return m ? make('firefox', { slug: m[1] }) : null;
  }
  if (host === 'clients2.google.com' || host === 'edge.microsoft.com') {
    const m = (url.searchParams.get('x') || '').match(/id=([a-p]{32})/);
    if (m) return make(host === 'edge.microsoft.com' ? 'edge' : 'chrome', { id: m[1] });
  }
  return null;
}

/** Validate a target object that crossed a message boundary. */
export function normalizeTarget(t) {
  if (!t || typeof t !== 'object' || !STORES[t.store] || t.store === 'local') return null;
  if (t.store === 'chrome' || t.store === 'edge') {
    return ID_RE.test(t.id || '') ? make(t.store, { id: t.id }) : null;
  }
  const slug = String(t.slug || '').trim();
  return /^[\w.@{}%-]{1,200}$/.test(slug) ? make(t.store, { slug }) : null;
}

export function storePageUrl(t) {
  if (!t) return null;
  switch (t.store) {
    case 'chrome': return `https://chromewebstore.google.com/detail/${t.id}`;
    case 'edge': return `https://microsoftedge.microsoft.com/addons/detail/${t.id}`;
    case 'opera': return `https://addons.opera.com/extensions/details/${encodeURIComponent(t.slug)}/`;
    case 'firefox': return `https://addons.mozilla.org/firefox/addon/${encodeURIComponent(t.slug)}/`;
    default: return null;
  }
}

export function browserVersion() {
  const m = (globalThis.navigator?.userAgent || '').match(/Chrom(?:e|ium)\/([\d.]+)/);
  return m ? m[1] : '131.0.0.0';
}

/** Direct package URL for stores that do not need an API lookup. */
export function directPackageUrl(t, prodVersion) {
  const pv = encodeURIComponent(prodVersion || browserVersion());
  switch (t.store) {
    case 'chrome':
      return `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=${pv}` +
        `&acceptformat=crx2,crx3&x=id%3D${t.id}%26installsource%3Dondemand%26uc`;
    case 'edge':
      return `https://edge.microsoft.com/extensionwebstorebase/v1/crx?response=redirect&prod=chromiumcrx` +
        `&prodchannel=&prodversion=${pv}&x=id%3D${t.id}%26installsource%3Dondemand%26uc`;
    case 'opera':
      return `https://addons.opera.com/extensions/download/${encodeURIComponent(t.slug)}/`;
    default:
      return null;
  }
}

export function firefoxApiUrl(slug) {
  return `https://addons.mozilla.org/api/v5/addons/addon/${encodeURIComponent(slug)}/`;
}

/** Guess the store an installed extension came from, using its update URL. */
export function storeFromUpdateUrl(updateUrl) {
  if (!updateUrl) return null;
  if (/clients2\.google\.com|chrome\.google\.com/.test(updateUrl)) return 'chrome';
  if (/edge\.microsoft\.com/.test(updateUrl)) return 'edge';
  if (/opera\.com/.test(updateUrl)) return 'opera';
  return null;
}

/** Strip the store suffix from a tab title ("uBlock Origin - Chrome Web Store"). */
export function cleanTitle(title) {
  return String(title || '')
    .replace(/\s+[-–—|]\s+(Chrome Web Store|Microsoft Edge Add-?ons|Add-ons for Firefox.*|Opera add-ons.*)$/i, '')
    .replace(/^Get\s+/, '')
    .trim();
}

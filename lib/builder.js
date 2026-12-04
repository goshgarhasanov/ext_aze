// Fetches a package and exposes the requested files as blob URLs for chrome.downloads.
// Runs in the Chromium offscreen document, or directly in Firefox's background page.

import { fetchPackage, describePackage } from './pipeline.js';
import { buildFilename } from './format.js';

const BLOB_TTL = 10 * 60 * 1000;
const live = new Map(); // url -> timer

function makeUrl(bytes, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  live.set(url, setTimeout(() => revokeUrl(url), BLOB_TTL));
  return url;
}

export function revokeUrl(url) {
  if (!live.has(url)) return;
  clearTimeout(live.get(url));
  live.delete(url);
  URL.revokeObjectURL(url);
}

export async function buildDownload({ target, format, settings }, progress) {
  const pkg = await fetchPackage(target, settings, progress);
  progress?.({ phase: 'process' });
  const info = await describePackage(pkg);

  const vars = { name: info.name, version: info.version, id: info.id || target.slug || '', store: target.store };
  const packedExt = pkg.kind === 'crx' ? 'crx' : target.store === 'firefox' ? 'xpi' : 'zip';
  const items = [];
  if (format === 'crx' || format === 'both') {
    items.push({ kind: packedExt, url: makeUrl(pkg.bytes, 'application/octet-stream'), filename: buildFilename(settings, vars, packedExt) });
  }
  if ((format === 'zip' || format === 'both') && items[0]?.kind !== 'zip') {
    items.push({ kind: 'zip', url: makeUrl(pkg.zipBytes, 'application/zip'), filename: buildFilename(settings, vars, 'zip') });
  }
  return {
    items,
    meta: {
      name: info.name,
      version: info.version,
      id: info.id,
      store: target.store,
      size: pkg.bytes.length,
      packed: pkg.kind === 'crx' ? pkg.crx.kind : 'zip',
      files: info.zip.entries.filter((e) => !e.dir).length,
    },
  };
}

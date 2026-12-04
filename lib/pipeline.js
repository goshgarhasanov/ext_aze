// Fetch a package from a store and turn it into something we can inspect or save.

import { directPackageUrl, firefoxApiUrl } from './stores.js';
import { fetchBytes, fetchJson, FetchError } from './net.js';
import { detectKind, parseCrx, idFromPublicKey } from './crx.js';
import { readZip } from './zip.js';
import { loadManifest } from './manifest.js';

async function resolveUrl(target, settings) {
  if (target.store === 'firefox') {
    const data = await fetchJson(firefoxApiUrl(target.slug));
    const url = data?.current_version?.file?.url;
    if (!url) throw new FetchError('Firefox Add-ons has no downloadable file for this add-on.', { code: 'missing' });
    return url;
  }
  const url = directPackageUrl(target, settings?.prodVersion);
  if (!url) throw new FetchError('Unsupported store.', { code: 'store' });
  return url;
}

/** Split raw bytes into package parts. Works for .crx, .zip and .xpi. */
export function unpackBytes(bytes) {
  const kind = detectKind(bytes);
  if (!kind) {
    const head = new TextDecoder().decode(bytes.subarray(0, 64)).trim();
    if (head.startsWith('<')) {
      throw new FetchError('The store returned a web page instead of a package. The item may be unavailable in your region or for this browser.', { code: 'not-package' });
    }
    throw new FetchError('This file is not a CRX, ZIP or XPI package.', { code: 'not-package' });
  }
  if (kind === 'crx') {
    const crx = parseCrx(bytes);
    return { kind: 'crx', crx, zipBytes: crx.zip };
  }
  return { kind: 'zip', crx: null, zipBytes: bytes };
}

export async function fetchPackage(target, settings, onProgress) {
  onProgress?.({ phase: 'resolve' });
  const url = await resolveUrl(target, settings);
  onProgress?.({ phase: 'download', loaded: 0, total: 0 });
  const { bytes, finalUrl } = await fetchBytes(url, {
    onProgress: (loaded, total) => onProgress?.({ phase: 'download', loaded, total }),
  });
  return { target, bytes, sourceUrl: finalUrl || url, ...unpackBytes(bytes) };
}

/** Read the central directory and manifest. Cheap compared with a full scan. */
export async function describePackage(pkg) {
  const zip = readZip(pkg.zipBytes);
  const meta = await loadManifest(zip);
  let crxId = pkg.crx?.crxId || null;
  if (!crxId && pkg.crx?.kind === 'crx2' && pkg.crx.proofs[0]?.publicKey) crxId = await idFromPublicKey(pkg.crx.proofs[0].publicKey);
  const id = crxId || pkg.target?.id ||
    meta.manifest.browser_specific_settings?.gecko?.id || meta.manifest.applications?.gecko?.id || null;
  return { zip, ...meta, id };
}

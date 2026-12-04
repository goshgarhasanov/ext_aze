// manifest.json loading with comment tolerance and __MSG_*__ localisation.

import { extractText, findEntry } from './zip.js';

/** Chrome accepts comments in manifest.json, so strip them outside strings. */
function stripComments(text) {
  let out = '';
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const n = text[i + 1];
    if (inStr) {
      out += c;
      if (c === '\\') { out += n ?? ''; i++; } else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; out += c; continue; }
    if (c === '/' && n === '/') { while (i < text.length && text[i] !== '\n') i++; out += '\n'; continue; }
    if (c === '/' && n === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++; i++; continue; }
    out += c;
  }
  return out;
}

export function parseJsonLoose(text) {
  const clean = String(text).replace(/^﻿/, '');
  try {
    return JSON.parse(clean);
  } catch {
    return JSON.parse(stripComments(clean).replace(/,(\s*[}\]])/g, '$1'));
  }
}

async function loadMessages(zip, locale) {
  const entry = findEntry(zip, `_locales/${locale}/messages.json`);
  if (!entry) return null;
  try {
    const json = parseJsonLoose(await extractText(zip, entry));
    const map = new Map();
    for (const [k, v] of Object.entries(json)) {
      if (v && typeof v.message === 'string') map.set(k.toLowerCase(), v.message);
    }
    return map;
  } catch {
    return null;
  }
}

export function localize(value, messages) {
  if (typeof value !== 'string' || !messages) return value;
  return value.replace(/__MSG_(\w+?)__/g, (m, key) => messages.get(key.toLowerCase()) ?? m);
}

export async function loadManifest(zip) {
  const entry = findEntry(zip, 'manifest.json');
  if (!entry) throw new Error('This package has no manifest.json at its root.');
  let manifest;
  try {
    manifest = parseJsonLoose(await extractText(zip, entry));
  } catch {
    throw new Error('manifest.json is not valid JSON.');
  }
  if (!manifest || typeof manifest !== 'object') throw new Error('manifest.json is empty.');

  const ui = (globalThis.navigator?.language || 'en').replace('-', '_');
  const candidates = [ui, ui.split('_')[0], manifest.default_locale].filter(Boolean);
  let messages = null;
  for (const loc of [...new Set(candidates)]) {
    messages = await loadMessages(zip, loc);
    if (messages) {
      // Fill gaps from the default locale.
      if (manifest.default_locale && loc !== manifest.default_locale) {
        const def = await loadMessages(zip, manifest.default_locale);
        if (def) for (const [k, v] of def) if (!messages.has(k)) messages.set(k, v);
      }
      break;
    }
  }

  const name = String(localize(manifest.name, messages) || '').trim() || 'Untitled extension';
  const shortName = localize(manifest.short_name, messages);
  const description = localize(manifest.description, messages) || '';
  return {
    manifest,
    messages,
    name,
    shortName,
    description,
    version: String(manifest.version || '0'),
    locales: zip.entries
      .map((e) => e.name.match(/^_locales\/([^/]+)\/messages\.json$/i)?.[1])
      .filter(Boolean),
  };
}

/** Pick the best icon path for a target size from the manifest. */
export function pickIcon(manifest, size = 128) {
  const sets = [
    manifest.icons,
    manifest.action?.default_icon,
    manifest.browser_action?.default_icon,
    manifest.page_action?.default_icon,
  ];
  for (const set of sets) {
    if (!set) continue;
    if (typeof set === 'string') return set;
    const sizes = Object.keys(set).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
    if (!sizes.length) continue;
    const best = sizes.find((s) => s >= size) ?? sizes[sizes.length - 1];
    return set[String(best)];
  }
  return null;
}

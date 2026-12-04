// Theme handling for extension pages. The boot script in ui/theme-boot.js
// applies the cached value before first paint; this keeps it in sync.

import { getSettings, setSettings } from './settings.js';

export function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'light' || theme === 'dark') root.dataset.theme = theme;
  else delete root.dataset.theme;
  try { localStorage.setItem('ext_aze.theme', theme); } catch { /* ignore */ }
}

export function effectiveTheme() {
  const t = document.documentElement.dataset.theme;
  if (t) return t;
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export async function initTheme(onChange) {
  const { theme } = await getSettings();
  applyTheme(theme);
  onChange?.(theme);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && changes.theme) {
      applyTheme(changes.theme.newValue);
      onChange?.(changes.theme.newValue);
    }
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => onChange?.(document.documentElement.dataset.theme || 'system'));
}

/** Flip between light and dark explicitly. */
export async function toggleTheme() {
  const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  await setSettings({ theme: next });
  return next;
}

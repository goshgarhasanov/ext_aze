// Small formatting helpers shared by every page.

export function formatBytes(n) {
  if (n == null || !Number.isFinite(n)) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${i === 0 ? n : n.toFixed(n < 10 ? 2 : 1)} ${units[i]}`;
}

export function formatNumber(n) {
  return new Intl.NumberFormat('en-US').format(n);
}

export function timeAgo(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d} d ago`;
  return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function sanitizeName(s) {
  return String(s ?? '')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '')
    .slice(0, 120);
}

export function applyTemplate(template, vars) {
  const d = new Date();
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return String(template || '{name}-{version}').replace(/\{(\w+)\}/g, (m, k) => (k === 'date' ? date : vars[k] ?? ''));
}

/** Build a safe relative path for chrome.downloads (folder/name.ext). */
export function buildFilename(settings, vars, ext) {
  let base = sanitizeName(applyTemplate(settings.template, vars)).replace(/^[-_ ]+|[-_ ]+$/g, '');
  if (!base) base = sanitizeName(vars.name) || vars.id || 'extension';
  const folder = String(settings.folder || '')
    .split(/[\\/]+/)
    .map(sanitizeName)
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
  return `${folder ? folder + '/' : ''}${base}.${ext}`;
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Tagged template that escapes interpolations unless wrapped with raw(). */
export function html(strings, ...values) {
  let out = '';
  strings.forEach((s, i) => {
    out += s;
    if (i < values.length) {
      const v = values[i];
      if (v && v.__raw) out += v.value;
      else if (Array.isArray(v)) out += v.map((x) => (x && x.__raw ? x.value : escapeHtml(x))).join('');
      else if (v !== false && v != null) out += escapeHtml(v);
    }
  });
  return { __raw: true, value: out };
}

export const raw = (value) => ({ __raw: true, value: String(value ?? '') });

export function render(el, tpl) {
  el.innerHTML = tpl.__raw ? tpl.value : escapeHtml(tpl);
}

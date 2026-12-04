// Static analysis: permissions with plain-language explanations, host access,
// content scripts, network endpoints and code signals.

import { extract } from './zip.js';

// risk: 3 = high, 2 = medium, 1 = low
const CATALOG = {
  activeTab: [1, 'Temporary access to the current tab when you click the extension.'],
  alarms: [1, 'Schedule code to run at specific times.'],
  background: [1, 'Keep running in the background after the browser window closes.'],
  bookmarks: [2, 'Read and change your bookmarks.'],
  browsingData: [3, 'Delete browsing data such as history, cookies and cache.'],
  certificateProvider: [3, 'Provide client certificates to the browser.'],
  clipboardRead: [3, 'Read whatever you copy to the clipboard.'],
  clipboardWrite: [1, 'Write to the clipboard.'],
  contentSettings: [3, 'Change site settings such as JavaScript, cookies and camera access.'],
  contextMenus: [1, 'Add items to the right-click menu.'],
  cookies: [3, 'Read and change cookies, including login sessions, on allowed sites.'],
  debugger: [3, 'Attach the debugger to pages: full control over page content and network.'],
  declarativeContent: [1, 'Show actions depending on page content.'],
  declarativeNetRequest: [1, 'Block or modify network requests using declared rules.'],
  declarativeNetRequestWithHostAccess: [2, 'Modify network requests on sites it has access to.'],
  declarativeNetRequestFeedback: [2, 'See which network requests matched its rules.'],
  desktopCapture: [3, 'Capture the contents of your screen.'],
  documentScan: [2, 'Use attached document scanners.'],
  downloads: [2, 'Manage your downloads.'],
  'downloads.open': [2, 'Open downloaded files.'],
  'downloads.ui': [1, 'Change the download shelf/bubble.'],
  enterprise: [2, 'Access enterprise device information.'],
  favicon: [1, 'Read site favicons.'],
  fileBrowserHandler: [2, 'Handle files in the ChromeOS file browser.'],
  fileSystemProvider: [2, 'Provide file systems on ChromeOS.'],
  fontSettings: [1, 'Change font settings.'],
  gcm: [1, 'Receive push messages.'],
  geolocation: [2, 'Know your physical location.'],
  history: [3, 'Read and change your full browsing history.'],
  identity: [2, 'Know the Google account you are signed in with (OAuth).'],
  'identity.email': [2, 'Read your account email address.'],
  idle: [1, 'Detect when the computer is idle.'],
  management: [3, 'Manage other extensions, apps and themes (disable, uninstall).'],
  nativeMessaging: [3, 'Talk to native programs installed on your computer.'],
  notifications: [1, 'Show desktop notifications.'],
  offscreen: [1, 'Create hidden documents for background work.'],
  pageCapture: [2, 'Save complete pages as MHTML.'],
  power: [1, 'Keep the system or display awake.'],
  printerProvider: [2, 'Provide printers to the browser.'],
  printing: [2, 'Send print jobs.'],
  privacy: [3, 'Change privacy-related browser settings.'],
  proxy: [3, 'Route all your traffic through a proxy server.'],
  readingList: [2, 'Read and change your reading list.'],
  runtime: [1, 'Basic runtime access.'],
  scripting: [2, 'Inject scripts and styles into pages it has access to.'],
  search: [1, 'Run searches with your default search engine.'],
  sessions: [2, 'Read recently closed tabs and synced devices.'],
  sidePanel: [1, 'Show content in the browser side panel.'],
  storage: [1, 'Store data locally.'],
  'system.cpu': [1, 'Read CPU information.'],
  'system.display': [1, 'Read display information.'],
  'system.memory': [1, 'Read memory information.'],
  'system.storage': [1, 'Read storage device information.'],
  tabCapture: [3, 'Capture audio and video of your tabs.'],
  tabGroups: [1, 'Organise tab groups.'],
  tabs: [2, 'See the URL and title of every tab.'],
  topSites: [2, 'Read your most visited sites.'],
  tts: [1, 'Speak text aloud.'],
  ttsEngine: [1, 'Provide a text-to-speech engine.'],
  unlimitedStorage: [1, 'Store unlimited data locally.'],
  userScripts: [3, 'Run user scripts on any page.'],
  vpnProvider: [3, 'Provide a VPN.'],
  wallpaper: [1, 'Change the ChromeOS wallpaper.'],
  webAuthenticationProxy: [3, 'Intercept web authentication (passkey) requests.'],
  webNavigation: [2, 'See every page you navigate to.'],
  webRequest: [2, 'Observe network requests.'],
  webRequestBlocking: [3, 'Block and rewrite network requests as they happen.'],
  webRequestAuthProvider: [2, 'Answer HTTP authentication prompts.'],
};

const BROAD_HOST = /^(<all_urls>|\*:\/\/\*\/\*|https?:\/\/\*\/\*|\*:\/\/\*\/|file:\/\/\/\*)$/;

function isHost(p) {
  return typeof p === 'string' && (p === '<all_urls>' || p.includes('://'));
}

export function describePermission(name) {
  const hit = CATALOG[name];
  if (hit) return { name, risk: hit[0], desc: hit[1] };
  if (name.startsWith('system.')) return { name, risk: 1, desc: 'Read system information.' };
  return { name, risk: 1, desc: 'No description available.' };
}

function hostEntry(pattern, optional = false) {
  const broad = BROAD_HOST.test(pattern);
  return {
    pattern,
    optional,
    risk: broad ? 3 : 2,
    desc: broad ? 'Read and change all your data on every website.' : 'Read and change your data on matching pages.',
  };
}

export function analyzeManifest(m) {
  const perms = Array.isArray(m.permissions) ? m.permissions : [];
  const optional = Array.isArray(m.optional_permissions) ? m.optional_permissions : [];
  const hostPerms = Array.isArray(m.host_permissions) ? m.host_permissions : [];
  const optionalHosts = Array.isArray(m.optional_host_permissions) ? m.optional_host_permissions : [];

  const permissions = [
    ...perms.filter((p) => typeof p === 'string' && !isHost(p)).map((p) => ({ ...describePermission(p), optional: false })),
    ...optional.filter((p) => typeof p === 'string' && !isHost(p)).map((p) => ({ ...describePermission(p), optional: true })),
  ].sort((a, b) => (a.optional - b.optional) || (b.risk - a.risk) || a.name.localeCompare(b.name));

  const hosts = [
    ...[...hostPerms, ...perms.filter(isHost)].map((p) => hostEntry(p)),
    ...[...optionalHosts, ...optional.filter(isHost)].map((p) => hostEntry(p, true)),
  ];

  const contentScripts = (Array.isArray(m.content_scripts) ? m.content_scripts : []).map((cs) => ({
    matches: cs.matches || [],
    js: cs.js || [],
    css: cs.css || [],
    allFrames: Boolean(cs.all_frames),
    runAt: cs.run_at || 'document_idle',
    world: cs.world || 'ISOLATED',
  }));
  for (const cs of contentScripts) {
    for (const p of cs.matches) {
      if (!hosts.some((h) => h.pattern === p)) hosts.push({ ...hostEntry(p), viaContentScript: true });
    }
  }

  const bg = m.background || {};
  let background = 'None';
  if (bg.service_worker) background = `Service worker · ${bg.service_worker}`;
  else if (bg.page) background = `Page · ${bg.page}${bg.persistent === false ? ' (event)' : ''}`;
  else if (bg.scripts) background = `Scripts · ${bg.scripts.length}${bg.persistent === false ? ' (event)' : ''}`;

  const war = m.web_accessible_resources || [];
  const warCount = war.reduce((n, w) => n + (typeof w === 'string' ? 1 : (w.resources || []).length), 0);

  const csp = typeof m.content_security_policy === 'string'
    ? m.content_security_policy
    : m.content_security_policy?.extension_pages || null;

  const score = Math.max(0, ...permissions.filter((p) => !p.optional).map((p) => p.risk), ...hosts.filter((h) => !h.optional).map((h) => h.risk));

  return {
    permissions,
    hosts,
    contentScripts,
    background,
    warCount,
    csp,
    externallyConnectable: m.externally_connectable?.matches || [],
    minimumVersion: m.minimum_chrome_version || m.browser_specific_settings?.gecko?.strict_min_version || null,
    updateUrl: m.update_url || null,
    homepage: /^https?:\/\//i.test(String(m.homepage_url || '')) ? m.homepage_url : null,
    risk: score,
  };
}

const IGNORED_HOSTS = /(^|\.)(w3\.org|example\.(com|org)|localhost|schema\.org|xmlns\.com|purl\.org|ogp\.me)$/i;
const SCAN_EXT = /\.(m?js|cjs|html?|json)$/i;

const SIGNALS = [
  { id: 'eval', level: 2, label: 'Uses eval()', re: /\beval\s*\(/ },
  { id: 'function', level: 2, label: 'Builds code with new Function()', re: /\bnew\s+Function\s*\(/ },
  { id: 'remote-script', level: 3, label: 'Injects <script> tags with a remote src', re: /createElement\(\s*['"`]script['"`]\s*\)[\s\S]{0,300}?\.src\s*=\s*['"`]https?:/ },
  { id: 'websocket', level: 1, label: 'Opens WebSocket connections', re: /new\s+WebSocket\s*\(/ },
  { id: 'cookie', level: 2, label: 'Reads document.cookie', re: /document\.cookie\b/ },
  { id: 'inject', level: 1, label: 'Injects scripts with the scripting API', re: /\b(scripting\.executeScript|tabs\.executeScript)\b/ },
  { id: 'wasm', level: 1, label: 'Loads WebAssembly', re: /WebAssembly\.(instantiate|compile)/ },
];

const OBFUSCATED = /\b_0x[0-9a-f]{4,6}\b/g;

function countMatches(text, re, limit) {
  re.lastIndex = 0;
  let n = 0;
  while (n < limit && re.exec(text)) n++;
  re.lastIndex = 0;
  return n;
}

const KEYLOG = /addEventListener\(\s*['"`](keydown|keypress|keyup|input)['"`]/;

/**
 * Scan text files for endpoints and risky patterns.
 * `onProgress(done, total)` is called as files are processed.
 */
export async function scanCode(zip, manifest, { onProgress, maxBytes = 40 * 1024 * 1024 } = {}) {
  const files = zip.entries.filter((e) => !e.dir && SCAN_EXT.test(e.name) && e.usize < 8 * 1024 * 1024);
  const contentJs = new Set((manifest.content_scripts || []).flatMap((c) => c.js || []).map((p) => p.replace(/^\.?\//, '')));
  const hosts = new Map();
  const found = new Map();
  const decoder = new TextDecoder();
  let budget = maxBytes;
  let jsLines = 0;
  let minified = 0;

  const flag = (id, level, label, file) => {
    if (!found.has(id)) found.set(id, { id, level, label, files: [] });
    const f = found.get(id);
    if (!f.files.includes(file) && f.files.length < 12) f.files.push(file);
  };

  for (let i = 0; i < files.length; i++) {
    const e = files[i];
    if (budget <= 0) break;
    budget -= e.usize;
    let text;
    try {
      text = decoder.decode(await extract(zip, e));
    } catch {
      continue;
    }
    const isJs = /\.(m?js|cjs)$/i.test(e.name);
    const isHtml = /\.html?$/i.test(e.name);

    if (isJs || isHtml) {
      for (const m of text.matchAll(/\b(?:https?|wss?):\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)) {
        const h = m[1].toLowerCase();
        if (IGNORED_HOSTS.test(h)) continue;
        const rec = hosts.get(h) || { host: h, count: 0, files: new Set() };
        rec.count++;
        rec.files.add(e.name);
        hosts.set(h, rec);
      }
      for (const s of SIGNALS) if (s.re.test(text)) flag(s.id, s.level, s.label, e.name);
      if (countMatches(text, OBFUSCATED, 25) >= 25) flag('obfuscation', 3, 'Obfuscator-style identifiers (_0x…)', e.name);
    }
    if (isJs) {
      const lines = text.split('\n').length;
      jsLines += lines;
      if (text.length > 20_000 && text.length / lines > 400) { minified++; flag('minified', 1, 'Minified bundles', e.name); }
      if (contentJs.has(e.name) && KEYLOG.test(text)) flag('keys', 2, 'Content script listens to keystrokes', e.name);
    }
    if (i % 8 === 0) onProgress?.(i + 1, files.length);
  }
  onProgress?.(files.length, files.length);

  const endpoints = [...hosts.values()]
    .map((h) => ({ host: h.host, count: h.count, files: [...h.files].slice(0, 8) }))
    .sort((a, b) => b.count - a.count || a.host.localeCompare(b.host));
  const signals = [...found.values()].sort((a, b) => b.level - a.level);
  return { endpoints, signals, jsLines, minified, scanned: files.length, truncated: budget <= 0 };
}

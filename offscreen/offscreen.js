// Offscreen document (Chromium only): service workers cannot create object URLs,
// so packages are built here and handed back as blob URLs.

import { buildDownload, revokeUrl } from '../lib/builder.js';
import { errorInfo } from '../lib/net.js';

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.to !== 'offscreen') return false;
  if (msg.type === 'build') {
    const progress = (p) => chrome.runtime.sendMessage({ type: 'progress', jobId: msg.jobId, ...p }).catch(() => {});
    buildDownload(msg, progress).then(
      (r) => sendResponse({ ok: true, ...r }),
      (e) => sendResponse({ ok: false, error: errorInfo(e) }),
    );
    return true;
  }
  if (msg.type === 'revoke') revokeUrl(msg.url);
  return false;
});

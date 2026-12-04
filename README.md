<p align="center">
  <img src="icons/icon128.png" width="96" height="96" alt="ext_aze icon">
</p>

<h1 align="center">ext_aze</h1>

<p align="center">
  Download any browser extension as <b>CRX</b> or <b>ZIP</b>, then look inside it before you install it.<br>
  Chrome Web Store · Edge Add-ons · Opera Add-ons · Firefox Add-ons
</p>

<p align="center">
  <img src="docs/popup-detected-light.png" width="300" alt="Popup on a store listing, light theme">
  &nbsp;
  <img src="docs/popup-detected-dark.png" width="300" alt="Popup on a store listing, dark theme">
</p>

---

Most extension downloaders do one thing: they hand you a `.crx`. **ext_aze** downloads from four stores and converts CRX to ZIP. It can also open a package and show you what it does: which permissions it asks for, which sites it can read, which servers its code talks to, and whether its signatures are valid.

Everything runs in your browser. No server, no analytics, no account.

## Features

| | |
|---|---|
| **4 stores** | Chrome Web Store, Microsoft Edge Add-ons, Opera Add-ons, Firefox Add-ons (XPI) |
| **CRX, ZIP or both** | Keep the signed original or get a ready-to-unzip archive. Opera's old CRX2 format is supported too |
| **Bulk download** | Paste many links or IDs (one per line). Two downloads run at a time, each with live progress |
| **Inspector** | Full-page viewer: file tree, syntax-highlighted source, image preview, hex view for binaries |
| **Permission report** | Every permission and host pattern explained in plain language, with a low/medium/high risk mark |
| **Signature check** | Verifies CRX3 RSA and ECDSA signatures and CRX2 signatures with WebCrypto, and derives the extension ID from the developer key |
| **Code signals** | Flags `eval`, `new Function`, remote `<script>` injection, `_0x…` obfuscation, `document.cookie`, keystroke listeners in content scripts, WebSocket, WASM |
| **Remote hosts** | Lists every hard-coded domain found in JS/HTML, sorted by how often it appears |
| **SHA-256** | Hashes of the package and of the inner archive, so you can compare builds |
| **Local files** | Drag a `.crx`, `.zip` or `.xpi` onto the inspector to analyse it offline |
| **Installed extensions** | Lists what is installed in your browser and re-downloads any of them from its store. You can also export the list as JSON. This uses an optional permission that is only requested when you open the tab |
| **History** | Every download is kept with name, version, size and format, so you can fetch it again in one click |
| **Store bar** | A small floating bar on listing pages (Edge, Opera and Firefox stores) |
| **Right-click menu** | "Download as ZIP / CRX" and "Inspect" on store pages and on links to them |
| **File names** | Template with `{name}` `{version}` `{id}` `{store}` `{date}`, optional subfolder, optional "Save as" dialog |
| **Light & dark** | Follows the system theme, or pick one. No flash on load |
| **Shortcut** | `Alt+Shift+D` opens the popup, `/` focuses the input, `Ctrl+Enter` downloads |

## Screenshots

### Inspector

<img src="docs/inspector-overview-light.png" alt="Inspector overview, light theme">

<img src="docs/inspector-overview-dark.png" alt="Inspector overview, dark theme">

<img src="docs/inspector-files-dark.png" alt="Source browser with file tree and highlighted code">

<img src="docs/inspector-integrity-light.png" alt="Integrity tab with verified signatures and hashes">

<img src="docs/inspector-empty.png" alt="Inspector start page with drop zone and recent downloads">

### Popup

<p>
  <img src="docs/popup-saved.png" width="260" alt="Download finished">
  <img src="docs/popup-queue.png" width="260" alt="Bulk download from Chrome and Firefox">
  <img src="docs/popup-settings.png" width="260" alt="Settings">
</p>
<p>
  <img src="docs/popup-dark.png" width="260" alt="Popup in dark theme">
</p>

### Store bar

<img src="docs/store-bar.png" alt="Floating download bar on Edge Add-ons">

## Browser support

| Browser | Package | Notes |
|---|---|---|
| Google Chrome 116+ | `ext_aze-chromium-*.zip` | |
| Microsoft Edge | `ext_aze-chromium-*.zip` | Bare IDs default to Edge Add-ons |
| Brave, Vivaldi, Opera, Arc, Yandex | `ext_aze-chromium-*.zip` | Any Chromium browser with Manifest V3 |
| Firefox 128+ | `ext_aze-firefox-*.zip` | Builds packages in the background page (Firefox has no offscreen API) |
| Safari | — | Not supported |

Browsers do not let extensions inject scripts into their own store, so the floating bar does not appear on the Chrome Web Store in Chromium browsers or on addons.mozilla.org in Firefox. On those pages, use the popup or the right-click menu.

## Install

### From source (Chromium)

1. `git clone https://github.com/goshgarhasanov/ext_aze.git`
2. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`, …)
3. Turn on **Developer mode**
4. Click **Load unpacked** and choose the `ext_aze` folder

### Firefox

```bash
python3 tools/build.py
```

Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and pick `dist/firefox/manifest.json`.
For a permanent install, sign `dist/ext_aze-firefox-*.zip` on [addons.mozilla.org](https://addons.mozilla.org/developers/).

## Build

```bash
python3 tools/build.py        # dist/ext_aze-chromium-<v>.zip and dist/ext_aze-firefox-<v>.zip
python3 tools/make_icons.py   # regenerate icons (needs Pillow)
```

There are no npm dependencies and no bundler. The source is plain ES modules.

## How it works

```
popup / store bar / context menu
          │  runtime.sendMessage({ type: 'download' })
          ▼
 background.js ──► Chromium: offscreen document   (service workers can't make blob URLs)
               └─► Firefox:  background page itself
          │
          ▼
 lib/pipeline.js   resolve store URL → fetch (timeouts, retries, status-aware errors)
 lib/crx.js        CRX2/CRX3 header → protobuf → signatures → archive
 lib/zip.js        central directory reader, inflate via DecompressionStream, ZIP64
 lib/manifest.js   comment-tolerant JSON, __MSG_*__ localisation, icon picking
          │
          ▼
 chrome.downloads.download(blob URL)  →  history
```

The inspector uses the same `lib/` modules and adds `lib/analyze.js` (permission catalogue and code scan) and `lib/highlight.js`.

### Endpoints used

| Store | URL |
|---|---|
| Chrome | `clients2.google.com/service/update2/crx?response=redirect&…` |
| Edge | `edge.microsoft.com/extensionwebstorebase/v1/crx?response=redirect&…` |
| Opera | `addons.opera.com/extensions/download/<slug>/` |
| Firefox | `addons.mozilla.org/api/v5/addons/addon/<slug>/` → `current_version.file.url` |

## Privacy

ext_aze only talks to the store URLs above, and only when you ask it to. It collects nothing, has no analytics and stores nothing outside your browser. Settings live in `chrome.storage.sync`, history in `chrome.storage.local`.

## Türkçe / Azərbaycanca

**ext_aze**, Chrome, Edge, Opera ve Firefox mağazalarındaki herhangi bir eklentiyi CRX veya ZIP olarak indirir. Kurmadan önce eklentinin içini gösterir: izinler, eriştiği siteler, kodun bağlandığı sunucular ve imza doğrulaması. Tüm işlemler tarayıcıda yapılır, hiçbir veri dışarı gönderilmez.

**ext_aze** Chrome, Edge, Opera və Firefox mağazalarından istənilən genişlənməni CRX və ya ZIP kimi yükləyir. Quraşdırmadan əvvəl içini göstərir: icazələr, saytlara giriş, kodun qoşulduğu serverlər və imza yoxlaması. Hər şey brauzerin içində işləyir.

---

<p align="center">
  <img src="docs/flag-az.svg" width="24" alt="Azerbaijan"> Made in Azerbaijan · MIT License
</p>

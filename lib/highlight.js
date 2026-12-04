// Tiny syntax highlighter for JS, JSON, CSS and HTML. Produces one HTML string per line.

import { escapeHtml } from './format.js';

const JS_KEYWORDS = 'await|async|break|case|catch|class|const|continue|debugger|default|delete|do|else|export|extends|finally|for|from|function|get|if|import|in|instanceof|let|new|of|return|set|static|super|switch|this|throw|try|typeof|var|void|while|with|yield';

const RULES = {
  js: new RegExp([
    '(\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/)', // 1 comment
    '("(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'|`(?:\\\\[\\s\\S]|[^`\\\\])*`)', // 2 string
    '\\b(true|false|null|undefined|NaN|Infinity)\\b', // 3 literal
    '\\b(\\d[\\d_]*(?:\\.\\d+)?(?:[eE][+-]?\\d+)?|0x[\\da-fA-F]+)\\b', // 4 number
    `\\b(${JS_KEYWORDS})\\b`, // 5 keyword
    '\\b(chrome|browser)(?=\\.)', // 6 api
  ].join('|'), 'g'),
  json: /("(?:\\.|[^"\\\n])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)/gi,
  css: /(\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(#[\da-f]{3,8}\b|\b\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|s|ms|deg)?\b)|(@[\w-]+)|([\w-]+)(?=\s*:)/gi,
  html: /(<!--[\s\S]*?-->)|(<\/?[\w-]+)|([\w:-]+)(=)("[^"]*"|'[^']*')|(\/?>)/g,
};

const CLASS = {
  js: [null, 'c', 's', 'l', 'n', 'k', 'a'],
  css: [null, 'c', 's', 'n', 'k', 'p'],
};

function tokens(text, lang) {
  const re = RULES[lang];
  const out = [];
  let last = 0;
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m[0] === '') { re.lastIndex++; continue; }
    if (m.index > last) out.push([text.slice(last, m.index), null]);
    if (lang === 'json') {
      if (m[1]) { out.push([m[1], m[2] ? 'p' : 's']); if (m[2]) out.push([m[2], null]); }
      else if (m[3]) out.push([m[3], 'l']);
      else out.push([m[4], 'n']);
    } else if (lang === 'html') {
      if (m[1]) out.push([m[1], 'c']);
      else if (m[2]) out.push([m[2], 'k']);
      else if (m[3]) { out.push([m[3], 'p']); out.push([m[4], null]); out.push([m[5], 's']); }
      else out.push([m[6], 'k']);
    } else {
      const idx = m.findIndex((g, i) => i > 0 && g !== undefined);
      out.push([m[0], CLASS[lang][idx] || null]);
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push([text.slice(last), null]);
  return out;
}

export function languageFor(path) {
  const ext = (path.match(/\.([^./]+)$/)?.[1] || '').toLowerCase();
  if (['js', 'mjs', 'cjs', 'ts', 'jsx', 'tsx'].includes(ext)) return 'js';
  if (['json', 'map', 'webmanifest'].includes(ext)) return 'json';
  if (['css', 'scss', 'less'].includes(ext)) return 'css';
  if (['html', 'htm', 'svg', 'xml', 'xhtml'].includes(ext)) return 'html';
  return null;
}

/** Highlight `text` and split into lines, keeping spans balanced across newlines. */
export function highlightLines(text, lang) {
  if (!lang || text.length > 1_500_000) return text.split('\n').map(escapeHtml);
  const lines = [''];
  for (const [chunk, cls] of tokens(text, lang)) {
    const parts = chunk.split('\n');
    parts.forEach((part, i) => {
      if (i > 0) lines.push('');
      if (!part) return;
      const esc = escapeHtml(part);
      lines[lines.length - 1] += cls ? `<span class="t-${cls}">${esc}</span>` : esc;
    });
  }
  return lines;
}

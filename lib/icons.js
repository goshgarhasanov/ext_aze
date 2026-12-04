// Inline SVG icon set. Hand-tuned 20px grid, 1.6 stroke, currentColor.

const s = (body, vb = '0 0 20 20') =>
  `<svg viewBox="${vb}" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

function starPoints(cx, cy, R, r, n = 8) {
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const rad = i % 2 ? r : R;
    const a = (Math.PI / n) * i - Math.PI / 2;
    pts.push(`${(cx + rad * Math.cos(a)).toFixed(2)},${(cy + rad * Math.sin(a)).toFixed(2)}`);
  }
  return pts.join(' ');
}

// Flag of Azerbaijan, 1:2. Blue, red and green bands; white crescent and eight-pointed star.
const FLAG_AZ =
  `<svg viewBox="0 0 1200 600" width="24" height="12" aria-label="Azerbaijan" role="img">` +
  `<rect width="1200" height="600" fill="#509E2F"/>` +
  `<rect width="1200" height="400" fill="#EF3340"/>` +
  `<rect width="1200" height="200" fill="#00B5E2"/>` +
  `<circle cx="570" cy="300" r="90" fill="#fff"/>` +
  `<circle cx="592.5" cy="300" r="75" fill="#EF3340"/>` +
  `<polygon fill="#fff" points="${starPoints(682, 300, 50, 21)}"/>` +
  `</svg>`;

export const ICONS = {
  crate: s('<path d="M3 7.5h14v8.25a1.25 1.25 0 0 1-1.25 1.25H4.25A1.25 1.25 0 0 1 3 15.75z"/><path d="M2.5 4.25A1.25 1.25 0 0 1 3.75 3h12.5a1.25 1.25 0 0 1 1.25 1.25V7.5h-15z"/><path d="M8 10.75h4"/>'),
  download: s('<path d="M10 3.5v9"/><path d="m6.25 9 3.75 3.75L13.75 9"/><path d="M4 16.5h12"/>'),
  inspect: s('<circle cx="8.75" cy="8.75" r="5"/><path d="m12.5 12.5 4 4"/>'),
  sun: s('<circle cx="10" cy="10" r="3.25"/><path d="M10 2.5v1.5M10 16v1.5M2.5 10H4M16 10h1.5M4.7 4.7l1.05 1.05M14.25 14.25l1.05 1.05M4.7 15.3l1.05-1.05M14.25 5.75l1.05-1.05"/>'),
  moon: s('<path d="M16.25 12.1A6.5 6.5 0 0 1 7.9 3.75a6.5 6.5 0 1 0 8.35 8.35z"/>'),
  sliders: s('<path d="M3.5 6h7M14.5 6h2M3.5 14h2M9.5 14h7"/><circle cx="12.5" cy="6" r="2"/><circle cx="7.5" cy="14" r="2"/>'),
  external: s('<path d="M11.5 3.5h5v5"/><path d="m16.5 3.5-7 7"/><path d="M14.5 11.5v4a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h4"/>'),
  copy: s('<rect x="7" y="7" width="9.5" height="9.5" rx="1.5"/><path d="M13 7V4.5A1 1 0 0 0 12 3.5H4.5a1 1 0 0 0-1 1V12a1 1 0 0 0 1 1H7"/>'),
  check: s('<path d="m4.5 10.5 3.5 3.5 7.5-8"/>'),
  close: s('<path d="m5 5 10 10M15 5 5 15"/>'),
  back: s('<path d="M12.5 4.5 7 10l5.5 5.5"/>'),
  chevron: s('<path d="m7.5 5 5 5-5 5"/>'),
  file: s('<path d="M11.5 2.75H6a1.25 1.25 0 0 0-1.25 1.25v12A1.25 1.25 0 0 0 6 17.25h8A1.25 1.25 0 0 0 15.25 16V6.5z"/><path d="M11.5 2.75V6.5h3.75"/>'),
  folder: s('<path d="M2.75 5.5A1.25 1.25 0 0 1 4 4.25h3.5L9 6h7a1.25 1.25 0 0 1 1.25 1.25v7.5A1.25 1.25 0 0 1 16 16H4a1.25 1.25 0 0 1-1.25-1.25z"/>'),
  upload: s('<path d="M10 13V4"/><path d="M6.25 7.5 10 3.75l3.75 3.75"/><path d="M4 16.5h12"/>'),
  trash: s('<path d="M3.5 5.5h13M8 5.5V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M5.25 5.5l.7 10.1a1.5 1.5 0 0 0 1.5 1.4h5.1a1.5 1.5 0 0 0 1.5-1.4l.7-10.1"/>'),
  redo: s('<path d="M15.5 4.5V8h-3.5"/><path d="M15.2 8A6 6 0 1 0 16 11"/>'),
  shield: s('<path d="M10 2.75 3.75 5v4.5c0 3.75 2.6 6.6 6.25 7.75 3.65-1.15 6.25-4 6.25-7.75V5z"/>'),
  alert: s('<path d="M10 3 2.5 16.5h15z"/><path d="M10 8v3.75M10 14.25v.01"/>'),
  export: s('<path d="M10 12.5V3.5"/><path d="m6.75 6.75 3.25-3.25 3.25 3.25"/><path d="M5 10H3.75v6.25h12.5V10H15"/>'),
  globe: s('<circle cx="10" cy="10" r="7"/><path d="M3 10h14M10 3c2 2.2 2.75 4.5 2.75 7S12 14.8 10 17c-2-2.2-2.75-4.5-2.75-7S8 5.2 10 3z"/>'),
  wrap: s('<path d="M3.5 5h13M3.5 10h10.25a2.25 2.25 0 0 1 0 4.5H10"/><path d="m11.5 13-1.5 1.5 1.5 1.5"/><path d="M3.5 15H7"/>'),
  flagAz: FLAG_AZ,
};

/** Replace every [data-icon] element's content with the matching SVG. */
export function hydrateIcons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) {
    const svg = ICONS[el.dataset.icon];
    if (svg && !el.firstElementChild) el.innerHTML = svg;
  }
}

// Generates the Alfaiz logo files (SVG) from code so they can be re-created at any time.
// Wordmark letters are converted to vector paths so the logo never depends on installed fonts.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const fontkit = require('fontkit');

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const fontFile = path.join(root, 'node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2');

export const BRAND = {
  emerald900: '#062F27',
  emerald700: '#0B5E4A',
  emerald600: '#0F7A5F',
  emerald500: '#14946F',
  spark: '#FF7A2F',
  sparkDark: '#E8611A',
  ink: '#0F1A17',
  white: '#FFFFFF',
};

// ---- Icon: an "A" whose crossbar is a rising growth arrow, in a rounded square ----
function iconInner() {
  return `
    <path d="M15.5 49 L32 14.5 L48.5 49" fill="none" stroke="#FFFFFF" stroke-width="7.2" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M17.5 40.5 L27 33.5 L33.5 37.5 L46.5 26" fill="none" stroke="${BRAND.spark}" stroke-width="5.4" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M39.6 23.2 L50.6 22.4 L49.4 33.2 Z" fill="${BRAND.spark}" stroke="${BRAND.spark}" stroke-width="1.6" stroke-linejoin="round"/>`;
}

function iconSymbol(id = 'alfaiz-icon') {
  return `
  <defs>
    <linearGradient id="${id}-bg" x1="6" y1="4" x2="58" y2="62" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="${BRAND.emerald500}"/>
      <stop offset="0.55" stop-color="${BRAND.emerald600}"/>
      <stop offset="1" stop-color="${BRAND.emerald900}"/>
    </linearGradient>
  </defs>
  <rect x="0" y="0" width="64" height="64" rx="16" fill="url(#${id}-bg)"/>${iconInner()}`;
}

// ---- Wordmark: "alfaiz" in Plus Jakarta Sans ExtraBold, with a spark replacing the dot of the i ----
function wordmark(color) {
  const font = fontkit.openSync(fontFile).getVariation({ wght: 760 });
  const scale = 46 / font.unitsPerEm; // cap/x-height sizing
  const text = 'alfaız'; // dotless i, we draw our own spark
  const run = font.layout(text);
  let x = 0;
  const paths = [];
  let iX = null;
  let iAdv = 0;
  run.glyphs.forEach((g, idx) => {
    const p = g.path.scale(scale, -scale).translate(x, 0);
    paths.push(p.toSVG());
    if (text[idx] === 'ı') { iX = x; iAdv = run.positions[idx].xAdvance * scale; }
    x += run.positions[idx].xAdvance * scale - 0.6; // tight tracking
  });
  const width = x;
  // Spark (small rotated rounded square) centred over the dotless i
  const glyphI = font.glyphForCodePoint(0x131);
  const bb = glyphI.bbox;
  const cx = iX + ((bb.minX + bb.maxX) / 2) * scale;
  const cy = -32.5; // sits where the dot of the i would be
  const s = 7;
  const spark = `<rect x="${(cx - s / 2).toFixed(2)}" y="${(cy - s / 2).toFixed(2)}" width="${s}" height="${s}" rx="1.6" transform="rotate(45 ${cx.toFixed(2)} ${cy.toFixed(2)})" fill="${BRAND.spark}"/>`;
  return { d: paths.join(' '), width, spark, color, iAdv };
}

function logoSvg({ dark }) {
  const wm = wordmark(dark ? BRAND.white : BRAND.ink);
  const iconSize = 56;
  const gap = 14;
  const height = 64;
  const baseline = 47;
  const totalW = Math.ceil(iconSize + gap + wm.width + 4);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} ${height}" width="${totalW}" height="${height}" role="img" aria-label="Alfaiz">
  <title>Alfaiz</title>
  <g transform="translate(0 ${(height - iconSize) / 2}) scale(${iconSize / 64})">${iconSymbol(dark ? 'afz-d' : 'afz-l')}
  </g>
  <g transform="translate(${iconSize + gap} ${baseline})">
    <path d="${wm.d}" fill="${wm.color}"/>
    ${wm.spark}
  </g>
</svg>
`;
}

function iconSvg(size = 64) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}" role="img" aria-label="Alfaiz">
  <title>Alfaiz</title>${iconSymbol('afz-i')}
</svg>
`;
}

// Monochrome icon (single colour) for stamps, watermarks and one-colour print
function iconMonoSvg(color) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img" aria-label="Alfaiz">
  <title>Alfaiz</title>
  <path d="M15.5 49 L32 14.5 L48.5 49" fill="none" stroke="${color}" stroke-width="7.2" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M17.5 40.5 L27 33.5 L33.5 37.5 L46.5 26" fill="none" stroke="${color}" stroke-width="5.4" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M39.6 23.2 L50.6 22.4 L49.4 33.2 Z" fill="${color}" stroke="${color}" stroke-width="1.6" stroke-linejoin="round"/>
</svg>
`;
}

const files = {
  'brand/alfaiz-logo-light.svg': logoSvg({ dark: false }),
  'brand/alfaiz-logo-dark.svg': logoSvg({ dark: true }),
  'brand/alfaiz-icon.svg': iconSvg(64),
  'brand/alfaiz-icon-mono-dark.svg': iconMonoSvg(BRAND.ink),
  'brand/alfaiz-icon-mono-white.svg': iconMonoSvg(BRAND.white),
  'client/public/favicon.svg': iconSvg(64),
  'client/public/logo-light.svg': logoSvg({ dark: false }),
  'client/public/logo-dark.svg': logoSvg({ dark: true }),
  'client/public/icon.svg': iconSvg(64),
  'server/assets/logo-light.svg': logoSvg({ dark: false }),
};
for (const [rel, content] of Object.entries(files)) {
  const out = path.join(root, rel);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, content);
  console.log('wrote', rel);
}

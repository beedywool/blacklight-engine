// The hub's icons in Mii Maker's style (blacklight-mii/tools/build-app-icons.mjs): the 12-wave
// "sunny" shape in BlackLight's colours, black with a white rim, and the white lightbulb glyph of the
// hanging-bulb logo. Writes public/favicon.svg and a 1024 px PNG that `tauri icon` turns into
// every size and format of the app icon (src-tauri/icons). Draws with rsvg-convert, else ImageMagick.
// Run: node scripts/build-app-icons.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
// The shape: 0..100 coordinates, the same in every BlackLight app
const SHAPE =
  'M99.2,50.0 L98.6,53.2 L96.8,56.2 L94.5,58.9 L92.2,61.3 L90.6,63.8 L89.8,66.5 L89.7,69.6 L89.8,73.0 L89.7,76.6 L88.9,79.8 L87.0,82.4 L84.1,84.1 L80.7,85.1 L77.3,85.5 L74.1,86.0 L71.4,87.0 L69.2,88.9 L67.1,91.4 L65.0,94.2 L62.5,96.6 L59.6,98.2 L56.4,98.6 L53.1,97.7 L50.0,96.0 L47.1,94.1 L44.4,92.7 L41.6,92.0 L38.7,92.2 L35.4,93.0 L31.9,93.6 L28.5,93.7 L25.4,92.6 L23.0,90.5 L21.2,87.5 L20.1,84.1 L19.1,80.9 L17.8,78.2 L15.9,76.2 L13.2,74.6 L10.2,73.0 L7.1,71.1 L4.8,68.7 L3.5,65.8 L3.4,62.5 L4.3,59.1 L5.6,55.8 L6.8,52.8 L7.2,50.0 L6.8,47.2 L5.6,44.2 L4.3,40.9 L3.4,37.5 L3.5,34.2 L4.8,31.3 L7.1,28.9 L10.2,27.0 L13.2,25.4 L15.9,23.8 L17.8,21.8 L19.1,19.1 L20.1,15.9 L21.2,12.5 L23.0,9.5 L25.4,7.4 L28.5,6.3 L31.9,6.4 L35.4,7.0 L38.7,7.8 L41.6,8.0 L44.4,7.3 L47.1,5.9 L50.0,4.0 L53.1,2.3 L56.4,1.4 L59.6,1.8 L62.5,3.4 L65.0,5.8 L67.1,8.6 L69.2,11.1 L71.4,13.0 L74.1,14.0 L77.3,14.5 L80.7,14.9 L84.1,15.9 L87.0,17.6 L88.9,20.2 L89.7,23.4 L89.8,27.0 L89.7,30.4 L89.8,33.5 L90.6,36.2 L92.2,38.7 L94.5,41.1 L96.8,43.8 L98.6,46.8 Z';
// Material Symbols Rounded "lightbulb", outlined, in font units (960 per em, y up): the kit's
// tools/glyph.py prints it from src/assets/fonts/material-symbols-rounded.woff2
const GLYPH =
  'M400 160H560Q560 127 536.5 103.5Q513 80 480.0 80.0Q447 80 423.5 103.5Q400 127 400 160ZM360 200Q343 200 331.5 211.5Q320 223 320.0 240.0Q320 257 331.5 268.5Q343 280 360 280H600Q617 280 628.5 268.5Q640 257 640.0 240.0Q640 223 628.5 211.5Q617 200 600 200ZM330 320Q261 361 220.5 430.0Q180 499 180 580Q180 705 267.5 792.5Q355 880 480.0 880.0Q605 880 692.5 792.5Q780 705 780 580Q780 499 739.5 430.0Q699 361 630 320ZM354 400H606Q651 432 675.5 479.0Q700 526 700 580Q700 672 636.0 736.0Q572 800 480.0 800.0Q388 800 324.0 736.0Q260 672 260 580Q260 526 284.5 479.0Q309 432 354 400ZM480 400Q480 400 480.0 400.0Q480 400 480 400Q480 400 480.0 400.0Q480 400 480.0 400.0Q480 400 480.0 400.0Q480 400 480 400Q480 400 480.0 400.0Q480 400 480 400Z';
const BLACK = '#000000';
const WHITE = '#ffffff';
const glyph = `<g transform="translate(50 50) scale(0.05625) translate(-480 480) scale(1 -1)"><path d="${GLYPH}" fill="${WHITE}"/></g>`;
const mark = `<path d="${SHAPE}" fill="${BLACK}" stroke="${WHITE}" stroke-width="2.5" transform="translate(50 50) scale(0.96) translate(-50 -50)"/>${glyph}`;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${mark}</svg>`;

writeFileSync(join(root, 'public/favicon.svg'), svg);
const src = join(mkdtempSync(join(tmpdir(), 'hub-icons-')), 'icon.svg');
writeFileSync(src, svg);
const out = join(root, 'src-tauri/icons/icon-source.png');
try {
  execFileSync('rsvg-convert', ['-w', '1024', '-h', '1024', '-o', out, src]);
} catch {
  execFileSync('convert', [
    '-background',
    'none',
    '-density',
    '1000',
    src,
    '-resize',
    '1024x1024',
    out,
  ]);
}
console.log(
  'public/favicon.svg, src-tauri/icons/icon-source.png: run `pnpm tauri icon src-tauri/icons/icon-source.png`',
);

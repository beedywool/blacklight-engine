// Run with `node e2e/fixtures/generate-rpg-battle-assets.mjs`. Generates the tiles of the battle
// fixture and of the docs example: grass, forest, rock, in squares and in diamonds.
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../packages/cli/package.json', import.meta.url));
const { PNG } = require('pngjs');

const GROUND = [0x2f5d3a, 0x21452c, 0x2b2c31];
const darker = (color) => ((color >> 1) & 0x7f7f7f) + ((color >> 2) & 0x3f3f3f);

function strip(files, width, height, inside) {
  const png = new PNG({ width: width * 3, height });
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width * 3; x++) {
      const tile = Math.floor(x / width);
      const u = ((x % width) + 0.5) / width;
      const v = (y + 0.5) / height;
      const edge = inside(u, v, width);
      if (edge < 0) continue;
      let color = edge < 1 ? darker(GROUND[tile]) : GROUND[tile];
      const dot = (cx, cy, r) => Math.hypot((u - cx) * (width / height), v - cy) < r;
      if (tile === 1 && (dot(0.36, 0.5, 0.13) || dot(0.54, 0.66, 0.13) || dot(0.64, 0.42, 0.13)))
        color = 0x3f8a4d;
      if (tile === 2 && dot(0.5, 0.5, 0.3)) color = v < 0.45 ? 0x7c808a : 0x5a5d66;
      png.data.set([color >> 16, (color >> 8) & 255, color & 255, 255], (y * width * 3 + x) * 4);
    }
  for (const file of files) writeFileSync(new URL(file, import.meta.url), PNG.sync.write(png));
}

// `inside` gives the distance to the border in pixels, negative outside.
strip(
  ['./rpg-battle/assets/ridge.png', '../../docs/examples/assets/ridge.png'],
  64,
  64,
  (u, v, w) => Math.min(u, v, 1 - u, 1 - v) * w,
);
strip(
  ['./rpg-battle/assets/ridge-iso.png'],
  96,
  48,
  (u, v, w) => ((1 - 2 * (Math.abs(u - 0.5) + Math.abs(v - 0.5))) * w) / 4,
);

// Run with `node e2e/fixtures/generate-core-maps-assets.mjs`. Generates the isometric tilesets of
// the runtime fixture and of the docs: ground tiles with their sides, walls and a tree.
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../packages/cli/package.json', import.meta.url));
const { PNG } = require('pngjs');
const folders = ['./runtime/scenes/iso/assets', '../../docs/examples/assets'];

/** A strip of `count` tiles of `width` × `height`; `paint(tile, x, y)` gives 0xrrggbb or nothing. */
function strip(name, count, width, height, paint) {
  const png = new PNG({ width: width * count, height });
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width * count; x++) {
      const color = paint(Math.floor(x / width), x % width, y);
      if (color === undefined) continue;
      const i = (y * width * count + x) * 4;
      png.data.set([color >> 16, (color >> 8) & 255, color & 255, 255], i);
    }
  for (const folder of folders)
    writeFileSync(new URL(`${folder}/${name}.png`, import.meta.url), PNG.sync.write(png));
}

const W = 64;
const H = 32;
/** In the diamond of a cell whose bounding box starts at `top`. */
const diamond = (x, y, top) =>
  Math.abs(x + 0.5 - W / 2) / (W / 2) + Math.abs(y + 0.5 - top - H / 2) / (H / 2) <= 1;
const shade = (color, k) =>
  (Math.round((color >> 16) * k) << 16) |
  (Math.round(((color >> 8) & 255) * k) << 8) |
  Math.round((color & 255) * k);

/** A block `tall` pixels high whose top face starts at `top`. */
function block(x, y, top, tall, color) {
  if (diamond(x, y, top)) return color;
  for (let side = 1; side <= tall; side++)
    if (diamond(x, y, top + side)) return shade(color, x < W / 2 ? 0.7 : 0.5);
  return undefined;
}

// 64 × 64: the top face, then 32 px of side that show where the ground in front is lower.
const GROUND = [0x5a8f4e, 0xa08b62, 0x3f76a8, 0x8a8a92];
strip('iso-ground', 4, W, 64, (tile, x, y) => {
  const inner = diamond((x - 32) * 1.04 + 32, (y - 16) * 1.04 + 16, 0);
  return block(x, y, 0, 32, inner || y > 16 ? GROUND[tile] : shade(GROUND[tile], 0.88));
});
// 64 × 96: a wall, a low crate, a tree.
strip('iso-blocks', 3, W, 96, (tile, x, y) => {
  if (tile === 0) {
    const color = block(x, y, 16, 48, 0xb9b4a8);
    // Courses of bricks on the sides.
    const base = y - Math.abs(x + 0.5 - 32) / -2;
    return color !== undefined && !diamond(x, y, 16) && Math.floor(base) % 12 === 0
      ? shade(color, 0.8)
      : color;
  }
  if (tile === 1) return block(x, y, 48, 16, 0xb07a3e);
  if (tile === 2) {
    const leaves = (x - 31.5) ** 2 / 22 ** 2 + (y - 34) ** 2 / 30 ** 2;
    if (leaves <= 1) return x < 30 ? 0x3f7d46 : 0x2f6337;
    if (Math.abs(x - 31.5) < 4 && y > 34 && y < 82) return 0x6b4a2f;
  }
  return undefined;
});

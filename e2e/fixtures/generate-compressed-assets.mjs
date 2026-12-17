// Writes the images of e2e/fixtures/compressed. Run from the repository root:
// node e2e/fixtures/generate-compressed-assets.mjs
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const { PNG } = createRequire(new URL('../../packages/cli/package.json', import.meta.url))('pngjs');
const out = join(import.meta.dirname, 'compressed/scenes/main/assets');

function image(name, width, height, color) {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) png.data.set(color(x, y), (y * width + x) * 4);
  writeFileSync(join(out, `${name}.png`), PNG.sync.write(png));
}
// Left to right: orange to blue; opaque at the top, transparent at the bottom.
image('glass', 1366, 620, (x, y) => [
  Math.round(255 - (x / 1365) * 200),
  120,
  Math.round(40 + (x / 1365) * 200),
  Math.round(255 - (y / 619) * 255),
]);
image('red', 64, 64, () => [230, 40, 40, 128]);
image('green', 64, 64, () => [40, 200, 60, 255]);

// Run with `node e2e/fixtures/generate-lights-assets.mjs`. Generates the lights fixture's art: grey
// tiles, isometric tiles, and a white dome with its normal map. The docs example uses the dome too.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../packages/cli/package.json', import.meta.url));
const { PNG } = require('pngjs');
const out = new URL('./lights/assets', import.meta.url).pathname;
const docs = new URL('../../docs/examples/assets', import.meta.url).pathname;
mkdirSync(out, { recursive: true });

function png(width, height, paint) {
  const p = new PNG({ width, height });
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) p.data.set(paint(x, y), (y * width + x) * 4);
  return PNG.sync.write(p);
}

// Wall and floor, 16 x 16 each.
writeFileSync(
  `${out}/walls.png`,
  png(32, 16, (x, y) => {
    if (x >= 16) return [200, 200, 200, 255];
    const joint = y % 8 === 0 || (x + (y >= 8 ? 8 : 0)) % 16 === 0;
    return joint ? [110, 110, 120, 255] : [160, 160, 175, 255];
  }),
);

// Isometric floor (32 x 16 diamond) and block (16 pixels high), 32 x 32 each.
writeFileSync(
  `${out}/blocks.png`,
  png(64, 32, (px, y) => {
    const x = px % 32;
    const diamond = (cy) => Math.abs(x - 15.5) / 16 + Math.abs(y - cy) / 8 <= 1;
    if (px < 32) return diamond(23.5) ? [200, 200, 200, 255] : [0, 0, 0, 0];
    if (diamond(7.5)) return [220, 220, 235, 255];
    const bottom = 23.5 + 8 * (1 - Math.abs(x - 15.5) / 16);
    if (y >= 7.5 && y <= bottom) return x < 16 ? [130, 130, 150, 255] : [100, 100, 120, 255];
    return [0, 0, 0, 0];
  }),
);

// A dome seen from above: flat white, all its shape is in the normal map (green is up).
const SIZE = 64;
const dome = (x, y) => {
  const nx = (x + 0.5 - SIZE / 2) / (SIZE / 2);
  const ny = (y + 0.5 - SIZE / 2) / (SIZE / 2);
  const d = nx * nx + ny * ny;
  return d > 1 ? undefined : [nx, ny, Math.sqrt(1 - d)];
};
const color = png(SIZE, SIZE, (x, y) => (dome(x, y) ? [230, 230, 230, 255] : [0, 0, 0, 0]));
const normals = png(SIZE, SIZE, (x, y) => {
  const [nx, ny, nz] = dome(x, y) ?? [0, 0, 1];
  const byte = (v) => Math.round((v * 0.5 + 0.5) * 255);
  return [byte(nx), byte(-ny), byte(nz), 255];
});
for (const dir of [out, docs]) {
  writeFileSync(`${dir}/dome.png`, color);
  writeFileSync(`${dir}/dome_n.png`, normals);
}

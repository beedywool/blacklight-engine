// OPT-04: `compressImages` in a release build, under its content security policy. The picture must
// be the one the normal images give, and a device without these formats gets the normal images.
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { run, serve } from './server';

const fixture = resolve(import.meta.dirname, 'fixtures/compressed');
const port = 5344;
let stop: (() => void) | undefined;
test.beforeAll(async () => {
  test.setTimeout(300_000);
  run('pnpm', ['build'], fixture);
  stop = await serve(fixture, 'preview', port);
});
test.afterAll(() => stop?.());

/** Colors at the middle of the images and between them, as the player sees them. */
async function colors(page: Page): Promise<number[][]> {
  const png = (await page.locator('#game canvas').screenshot()).toString('base64');
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    context.drawImage(image, 0, 0);
    const scale = image.width / 640;
    return [
      [30, 30],
      [190, 100],
      [350, 60],
      [190, 130],
      [190, 165],
      [500, 80],
      [500, 240],
      [600, 340],
    ].map(([x, y]) => [...context.getImageData(x! * scale, y! * scale, 1, 1).data.slice(0, 3)]);
  }, png);
}

async function open(page: Page): Promise<{ errors: string[]; requested: string[] }> {
  const errors: string[] = [];
  const requested: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type()) && !m.location().url.endsWith('/favicon.ico'))
      errors.push(m.text());
  });
  page.on('request', (r) => requested.push(new URL(r.url()).pathname));
  await page.goto(`http://localhost:${port}/`);
  await expect(page.locator('#game')).toHaveAttribute('data-blacklight-state', 'running', {
    timeout: 30_000,
  });
  return {
    errors: errors.filter((e) => !/GPU stall|GL Driver|No available adapters/.test(e)),
    requested,
  };
}

test('draws compressed images like the normal ones', async ({ page, browser }) => {
  expect(readdirSync(join(fixture, 'dist/assets')).filter((f) => f.endsWith('.ktx2'))).toHaveLength(
    2,
  );
  const { errors, requested } = await open(page);
  expect(errors).toEqual([]);
  await expect(page.locator('#game')).toHaveAttribute('data-format', /^(bc|etc2|astc)/);
  // The two columns of padding are not part of the picture.
  await expect(page.locator('#game')).toHaveAttribute('data-size', '1366x620');
  expect(requested.some((p) => p.endsWith('.ktx2'))).toBe(true);
  expect(requested.some((p) => /(glass|atlas).*\.png$/.test(p))).toBe(false);

  // A device that reads none of the formats.
  const other = await browser.newPage();
  await other.addInitScript(() => {
    for (const type of [WebGL2RenderingContext, WebGLRenderingContext]) {
      const { getExtension } = type.prototype;
      type.prototype.getExtension = function (this: WebGLRenderingContext, name: string) {
        return /compressed_texture|texture_compression/.test(name)
          ? null
          : (getExtension.call(this, name) as never);
      } as never;
    }
  });
  const plain = await open(other);
  expect(plain.errors).toEqual([]);
  await expect(other.locator('#game')).toHaveAttribute('data-format', /^bgra8|^rgba8/);
  expect(plain.requested.some((p) => p.endsWith('.ktx2'))).toBe(false);

  const [a, b] = [await colors(page), await colors(other)];
  a.forEach((color, i) =>
    color.forEach((value, c) =>
      expect(Math.abs(value - b[i]![c]!), `point ${i}, ${color} and ${b[i]}`).toBeLessThanOrEqual(
        6,
      ),
    ),
  );
});

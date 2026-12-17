// WTR-02 to WTR-04 (e2e/fixtures/water): the water surface after a splash, floating physics bodies
// and the particle fluid, each drawn at a fixed step, and the surface without Rapier.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Game } from '@blacklight/core';
import { run, serve } from './server';
import { RENDERING_RETRIES } from './tiers';

const require = createRequire(resolve(import.meta.dirname, '../packages/cli/package.json'));
const { PNG } = require('pngjs') as {
  PNG: { sync: { read(data: Buffer): { width: number; data: Buffer } } };
};

test.describe.configure({ retries: RENDERING_RETRIES, mode: 'serial' });

const fixture = resolve(import.meta.dirname, 'fixtures/water');
const port = 5446;

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    // Full Chrome asks for /favicon.ico, which the fixture does not have.
    if (message.type() === 'error' && !message.location().url.endsWith('/favicon.ico'))
      errors.push(message.text());
  });
  return errors;
}

/** Starts a scene and runs it by hand: the frame does not depend on the machine's speed. */
async function open(page: Page, scene: string, steps: number, params?: unknown): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`http://localhost:${port}/`);
  await page.waitForFunction(() => window.blacklight?.scene !== undefined, undefined, {
    timeout: 60_000,
  });
  await page.evaluate(
    async ([scene, steps, params]) => {
      const game = window.blacklight;
      game.pause();
      // A new scene from step 0, whatever ran while the page loaded.
      await game.goto(scene as never, params);
      game.step(steps as number);
    },
    [scene, steps, params] as const,
  );
}

const shot = (page: Page, name: string) =>
  expect(page.locator('#game canvas')).toHaveScreenshot(name, { timeout: 30_000 });

test.describe('dev server', () => {
  let stop: (() => void) | undefined;
  test.beforeAll(async () => {
    stop = await serve(fixture, 'dev', port);
  });
  test.afterAll(() => stop?.());

  test('a stone makes waves and drops; the surface loads no physics engine', async ({ page }) => {
    const errors = collectErrors(page);
    await open(page, 'pool', 10);
    const loaded = await page.evaluate(() =>
      performance.getEntriesByType('resource').map((entry) => entry.name),
    );
    expect(loaded.some((url) => /physics.*water/.test(url))).toBe(true);
    expect(loaded.filter((url) => /rapier/.test(url))).toEqual([]);
    await shot(page, 'surface-calm.png');
    await page.evaluate(() => window.blacklight.step(44));
    await shot(page, 'surface-splash.png');
    await page.evaluate(() => window.blacklight.step(40));
    await shot(page, 'surface-waves.png');
    expect(errors).toEqual([]);
  });

  test('bodies float by their density, and the boat stays upright', async ({ page }) => {
    const errors = collectErrors(page);
    await open(page, 'harbor', 60);
    await shot(page, 'harbor-falling.png');
    const bodies = await page.evaluate(() => {
      window.blacklight.step(900);
      return window.blacklight
        .scene!.objects.filter((o) => o.behaviors.length > 0)
        .slice(1)
        .map((o) => ({ y: o.y, rotation: o.rotation }));
    });
    const [plank, boat, ball, crate, stone] = bodies;
    expect(Math.abs(plank!.y - 380)).toBeLessThan(5);
    expect(Math.abs(boat!.rotation)).toBeLessThan(0.1);
    expect(ball!.y).toBeLessThan(370);
    expect(Math.abs(crate!.rotation)).toBeLessThan(0.1);
    expect(stone!.y).toBeGreaterThan(640);
    await shot(page, 'harbor-settled.png');
    expect(errors).toEqual([]);
  });

  test('the fluid flows around solids and fills the basin, the same in both drawings', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    const particles = () =>
      page.evaluate(
        () =>
          (window.blacklight.scene as unknown as { fluid: { particles: unknown[] } }).fluid
            .particles,
      );
    await open(page, 'tank', 120, { quality: 'smooth' });
    await shot(page, 'fluid-pouring.png');
    await page.evaluate(() => window.blacklight.step(480));
    await shot(page, 'fluid-settled.png');
    const smooth = await particles();
    const poured = await page.evaluate(
      () => (window.blacklight.scene as unknown as { poured: number }).poured,
    );
    expect(poured).toBeGreaterThan(300);
    // Nothing leaked through the walls.
    expect(smooth).toHaveLength(poured);
    await open(page, 'tank', 600, { quality: 'simple' });
    await shot(page, 'fluid-simple.png');
    expect(await particles()).toEqual(smooth);
    expect(errors).toEqual([]);
  });
});

// Each scene is a chunk of its own: Pixi's mesh and particle code arrives with the scene that uses
// it, after the renderer started (packages/physics/src/pipes.ts).
test.describe('release build', () => {
  const releasePort = 5449;
  let stop: (() => void) | undefined;
  test.beforeAll(async () => {
    run('pnpm', ['build'], fixture);
    stop = await serve(fixture, 'preview', releasePort);
  });
  test.afterAll(() => stop?.());

  for (const [query, scene] of [
    ['', 'pool'],
    ['?bench=fluid-smooth', 'bench'],
    ['?bench=fluid-simple', 'bench'],
  ] as const)
    test(`draws ${query || 'the surface'} without errors`, async ({ page }) => {
      const errors = collectErrors(page);
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.goto(`http://localhost:${releasePort}/${query}`);
      await expect(page.locator('#game')).toHaveAttribute('data-blacklight-scene', scene, {
        timeout: 30_000,
      });
      await expect
        .poll(
          async () => {
            const png = PNG.sync.read(await page.screenshot());
            // Lower middle of the screen: under the surface, or in the fluid's basin.
            const at = (640 * png.width + 560) * 4;
            return png.data[at + 2]! - png.data[at]!;
          },
          { timeout: 30_000 },
        )
        .toBeGreaterThan(40);
      expect(errors).toEqual([]);
    });
});

declare global {
  interface Window {
    blacklight: Game;
  }
}

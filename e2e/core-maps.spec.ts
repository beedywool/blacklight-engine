// Depth sorting (static layerSort), isometric maps from a .tilemap.json, heights and picking, read
// from the pixels Chromium shows (e2e/fixtures/runtime, scenes `depth` and `iso`).
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { GameObject, GridMovement, LoadedTilemap, Scene } from '@blacklight/core';
import { serve } from './server';
import { RENDERING_RETRIES } from './tiers';

test.describe.configure({ retries: RENDERING_RETRIES });

const port = 5417;
const require = createRequire(resolve(import.meta.dirname, '../packages/cli/package.json'));
const { PNG } = require('pngjs') as {
  PNG: { sync: { read(data: Buffer): { width: number; height: number; data: Buffer } } };
};
let stop: (() => void) | undefined;
let errors: string[] = [];

type Iso = Scene & { map: LoadedTilemap; pawns: GameObject[] };

test.beforeAll(async () => {
  stop = await serve(resolve(import.meta.dirname, 'fixtures/runtime'), 'dev', port);
});
test.afterAll(() => stop?.());
test.beforeEach(() => {
  errors = [];
});
test.afterEach(() => expect(errors).toEqual([]));

/** Starts a scene and runs it by hand. */
async function open(page: Page, scene: string, params?: object): Promise<void> {
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 640, height: 360 });
  await page.goto(`http://localhost:${port}/`);
  await page.waitForFunction(() => window.blacklight?.scene !== undefined, undefined, {
    timeout: 60_000,
  });
  await page.evaluate(
    async ([scene, params]) => {
      const game = window.blacklight;
      game.pause();
      await game.goto(scene as never, params);
      game.step(1);
    },
    [scene, params] as const,
  );
}

/** Colors at points of the scene, as `rrggbb`. */
async function colors(page: Page, points: [number, number][]): Promise<string[]> {
  const at = await page.evaluate(
    (points) => points.map(([x, y]) => window.blacklight.scene!.camera.toScreen({ x, y })),
    points,
  );
  const size = await page.evaluate(() => {
    const { width, height } = window.blacklight.scene!;
    return { width, height };
  });
  const { width, height, data } = PNG.sync.read(await page.locator('#game canvas').screenshot());
  return at.map(({ x, y }) => {
    const px = Math.floor((x * width) / size.width);
    const py = Math.floor((y * height) / size.height);
    return data.subarray((py * width + px) * 4, (py * width + px) * 4 + 3).toString('hex');
  });
}

test('a sorted layer draws back to front, whatever the spawn order', async ({ page }) => {
  await open(page, 'depth');
  // Where front and middle overlap, then middle and back.
  const overlaps: [number, number][] = [
    [105, 100],
    [130, 80],
  ];
  expect(await colors(page, overlaps)).toEqual(['ff0000', '00ff00']);
  await page.evaluate(() => {
    const game = window.blacklight;
    (game.scene as Scene).objects.find((o) => o.label === 'back')!.y = 130;
    game.step(1);
  });
  expect(await colors(page, overlaps)).toEqual(['ff0000', '0000ff']);

  await open(page, 'depth', { sorted: false });
  expect(await colors(page, overlaps)).toEqual(['00ff00', '0000ff']);
});

test('walls of an isometric map hide what is behind them', async ({ page }) => {
  await open(page, 'iso');
  await expect(page.locator('#game canvas')).toHaveScreenshot('iso-town.png');
  const pawn = (index: number, up: number) =>
    page.evaluate(
      ([index, up]): [number, number] => {
        const { x, y, elevation } = (window.blacklight.scene as Iso).pawns[index]!;
        return [x, y - elevation - up];
      },
      [index, up] as const,
    );
  const RED = 'ff3b30';
  const [behind, before, raised, crate, crateHead] = await colors(page, [
    await pawn(0, 4), // the feet of the one behind the wall
    await pawn(1, 30),
    await pawn(2, 4),
    await pawn(3, 2),
    await pawn(3, 30),
  ]);
  expect(behind).not.toBe(RED);
  expect([before, raised]).toEqual([RED, RED]);
  expect([crate, crateHead]).toEqual([expect.stringMatching(/./), RED]);
});

test('pawns climb stairs, walk behind walls, and the pointer picks the cell that is seen', async ({
  page,
}) => {
  await open(page, 'iso');
  const result = await page.evaluate(() => {
    const game = window.blacklight;
    const scene = game.scene as Iso;
    const { ground } = scene.map;
    const pawn = scene.pawns[1]!;
    const grid = pawn.behavior<GridMovement>('gridMovement')!;
    const walks = grid.moveTo(8, 0);
    const through = grid.path.some((c) => c.column === 7 && c.row === 3);
    game.step(400);
    const top = ground.cellToScene(8, 1);
    const seen = ground.pickCell(top.x, top.y - top.elevation);
    return {
      walks,
      through,
      cell: grid.cell,
      elevation: pawn.elevation,
      seen,
      tags: scene.map.objects.map((o) => o.name),
      intoWall: grid.moveTo(1, 3),
    };
  });
  expect(result).toEqual({
    walks: true,
    through: true, // the only step up to the raised ground
    cell: { column: 8, row: 0 },
    elevation: 32,
    seen: { column: 8, row: 1 },
    tags: ['start', 'tree', 'yard'],
    intoWall: false,
  });
  await expect(page.locator('#game canvas')).toHaveScreenshot('iso-climbed.png');
});

// LGT gate (e2e/fixtures/lights): what is lit, what is in shadow, both looks, cameras, the HUD and
// the fallbacks, read from the pixels Chromium shows.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Game } from '@blacklight/core';
import type * as Lights from '@blacklight/lights';
import { rendererScript } from './bench-shared';
import { serve } from './server';
import { RENDERING_RETRIES } from './tiers';

test.describe.configure({ retries: RENDERING_RETRIES });

const fixture = resolve(import.meta.dirname, 'fixtures/lights');
const port = 5336;
const require = createRequire(resolve(import.meta.dirname, '../packages/cli/package.json'));
const { PNG } = require('pngjs') as {
  PNG: { sync: { read(data: Buffer): { width: number; height: number; data: Buffer } } };
};

type Rgb = [number, number, number];
interface Shot {
  at(x: number, y: number): Rgb;
  /** Brightness of a point, 0 to 255. */
  level(x: number, y: number): number;
}

const AMBIENT = 32;
let stop: (() => void) | undefined;
let errors: string[] = [];

test.beforeAll(async () => {
  stop = await serve(fixture, 'dev', port);
});
test.afterAll(() => stop?.());

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/favicon|404/.test(message.text()))
      errors.push(message.text());
  });
  await page.setViewportSize({ width: 640, height: 360 });
  await page.goto(`http://localhost:${port}/`);
  await expect(page.locator('#game')).toHaveAttribute('data-blacklight-state', 'running', {
    timeout: 60_000,
  });
  await page.waitForFunction(() => !!window.blacklight && !!window.blacklightLights);
  await page.evaluate(() => window.blacklight.pause());
});
test.afterEach(() => expect(errors).toEqual([]));

/** Starts a scene; `change` then edits it, in the page. */
async function start(
  page: Page,
  scene: string,
  params?: unknown,
  change?: (game: Game, lights: typeof Lights) => void,
): Promise<void> {
  await page.evaluate(
    async ({ scene, params }) => {
      await window.blacklight.goto(scene as never, params);
    },
    { scene, params },
  );
  if (change) await edit(page, change);
  else await edit(page, () => {});
}

async function edit(page: Page, change: (game: Game, lights: typeof Lights) => void) {
  await page.evaluate(`(${change.toString()})(window.blacklight, window.blacklightLights)`);
  await page.evaluate(() => {
    window.blacklight.step(1);
    window.blacklight.app.render();
  });
}

async function shoot(page: Page): Promise<Shot> {
  const png = PNG.sync.read(await page.screenshot());
  const at = (x: number, y: number): Rgb => {
    const i = (Math.round(y) * png.width + Math.round(x)) * 4;
    return [png.data[i]!, png.data[i + 1]!, png.data[i + 2]!];
  };
  return { at, level: (x, y) => Math.max(...at(x, y)) };
}

const stats = (page: Page) =>
  page.evaluate(() => {
    const { scene } = window.blacklight;
    return { ...window.blacklightLights.lighting(scene!).stats };
  });

test('smooth: gradient, soft shadow, unlit layer and HUD', async ({ page }) => {
  await start(page, 'smooth');
  const shot = await shoot(page);
  expect(shot.level(320, 180)).toBe(255);
  // Fades without steps.
  const fade = [160, 140, 120, 100].map((x) => shot.level(x, 180));
  expect(fade).toEqual([...fade].sort((a, b) => b - a));
  expect(new Set(fade).size).toBe(4);
  expect(Math.abs(shot.level(40, 180) - AMBIENT)).toBeLessThanOrEqual(1);
  // The box is lit, the floor behind it only gets the ambient light.
  expect(shot.level(400, 180)).toBeGreaterThan(200);
  expect(Math.abs(shot.level(470, 180) - AMBIENT)).toBeLessThanOrEqual(2);
  // Same distance from the lamp, no box in between.
  expect(shot.level(170, 180)).toBeGreaterThan(120);
  // Across the side of the shadow brightness changes over many pixels.
  const side = Array.from({ length: 70 }, (_, i) => shot.level(480, 190 + i));
  const between = side.filter((v) => v > AMBIENT + 8 && v < Math.max(...side) - 8);
  expect(between.length).toBeGreaterThan(8);
  expect(shot.at(40, 40)).toEqual([255, 255, 255]);
  expect(shot.at(600, 40)).toEqual([255, 255, 255]);
  expect(await stats(page)).toMatchObject({ views: 1, lights: 1, shadowed: 1, edges: 3 });
  await expect(page.locator('#game canvas')).toHaveScreenshot('lights-smooth.png');
});

test('smooth: solid tiles, colored lights', async ({ page }) => {
  await start(page, 'smooth', { walls: true });
  const shot = await shoot(page);
  // Right behind a pillar, below the lamp, and between two pillars at the same distance.
  expect(shot.level(312, 275)).toBeLessThan(80);
  expect(shot.level(345, 275)).toBeGreaterThan(150);
  // Nothing gets through the long wall.
  expect(Math.abs(shot.level(320, 340) - AMBIENT)).toBeLessThanOrEqual(2);
  const [r, , b] = shot.at(80, 200);
  expect(r).toBeGreaterThan(b + 60);
  await expect(page.locator('#game canvas')).toHaveScreenshot('lights-walls.png');
});

test('pixel: hard steps and hard shadows on the pixel grid', async ({ page }) => {
  await start(page, 'pixel');
  const shot = await shoot(page);
  // Along a ray there are only as many levels as steps, plus the ambient light.
  const levels = new Set(Array.from({ length: 220 }, (_, i) => shot.level(320, 180 + (i % 180))));
  expect(levels.size).toBeGreaterThanOrEqual(4);
  expect(levels.size).toBeLessThanOrEqual(5);
  // Every 4 x 4 block has one color.
  let mixed = 0;
  for (let y = 100; y < 260; y += 4)
    for (let x = 240; x < 480; x += 4) {
      const first = shot.at(x, y).join();
      if ([1, 2, 3].some((d) => shot.at(x + d, y + d).join() !== first)) mixed++;
    }
  expect(mixed).toBe(0);
  expect(shot.level(400, 180)).toBeGreaterThan(120);
  expect(shot.level(440, 180)).toBe(AMBIENT);
  // The sides of the shadow: lit or not, nothing in between.
  const side = new Set(Array.from({ length: 60 }, (_, i) => shot.level(440, 180 + i)));
  expect(side.size).toBeLessThanOrEqual(3);
  await expect(page.locator('#game canvas')).toHaveScreenshot('lights-pixel.png');
});

test('objects opt out of shadows, and what carries a light does not block it', async ({ page }) => {
  await start(page, 'smooth', undefined, (game, lights) =>
    lights.setCastsShadow(game.scene!.find('Box')!, false),
  );
  expect((await shoot(page)).level(470, 180)).toBeGreaterThan(120);
  await edit(page, (game, lights) => {
    const box = game.scene!.find('Box')!;
    lights.setCastsShadow(box, true);
    const lamp = game.scene!.find('PointLight')!;
    lamp.x = -80;
    lamp.y = 0;
    box.addChild(lamp);
  });
  expect((await shoot(page)).level(470, 180)).toBeGreaterThan(120);
});

test('the light follows zoom, rotation, shake, split screen and the window', async ({ page }) => {
  // The floor, the lamp and the box keep their light wherever the camera puts them.
  const expectLit = async (shot: Shot, camera = 0) => {
    const points = await page.evaluate((index) => {
      const { scene, viewport } = window.blacklight;
      const camera = scene!.cameras[index]!;
      const shake = camera.shakeOffset;
      const at = (x: number, y: number) => {
        const p = camera.toScreen({ x: x - shake.x, y: y - shake.y });
        return [p.x * viewport.scale + viewport.originX, p.y * viewport.scale + viewport.originY];
      };
      const canvas = window.blacklight.app.canvas.getBoundingClientRect();
      return [at(320, 180), at(400, 180), at(455, 180), at(185, 180)].map(([x, y]) => [
        x! + canvas.left,
        y! + canvas.top,
      ]);
    }, camera);
    const [lamp, box, shadow, open] = points.map(([x, y]) => shot.level(x!, y!));
    expect(lamp).toBe(255);
    expect(box).toBeGreaterThan(200);
    expect(shadow).toBeLessThan(AMBIENT + 6);
    expect(open).toBeGreaterThan(130);
  };
  await start(page, 'smooth', undefined, (game) => {
    const { camera } = game.scene!;
    camera.zoom = 1.5;
    camera.rotation = 0.7;
    camera.x = 340;
  });
  await expectLit(await shoot(page));
  await edit(page, (game) => {
    game.scene!.camera.rotation = 0;
    game.scene!.camera.shake(12, 5000);
  });
  await expectLit(await shoot(page));
  await edit(page, (game) => {
    const scene = game.scene!;
    scene.camera.zoom = 0.9;
    scene.camera.viewport = { x: 0, y: 0, width: 0.5, height: 1 };
    const second = scene.addCamera({ x: 0.5, y: 0, width: 0.5, height: 1 });
    second.x = 330;
    second.zoom = 0.6;
    second.rotation = -0.3;
  });
  const split = await shoot(page);
  await expectLit(split, 0);
  await expectLit(split, 1);
  expect((await stats(page)).views).toBeGreaterThanOrEqual(2);

  await page.setViewportSize({ width: 1000, height: 640 });
  await expect
    .poll(() => page.evaluate(() => window.blacklight.viewport.canvasWidth))
    .toBeGreaterThan(900);
  await edit(page, () => {});
  const resized = await shoot(page);
  await expectLit(resized, 0);
  await expectLit(resized, 1);
});

test('normal maps shade the side towards the light, mirrored and turned too', async ({ page }) => {
  // The dome is at (240, 180), left of the lamp.
  await start(page, 'smooth', { dome: true });
  const sides = async () => {
    const shot = await shoot(page);
    return {
      left: shot.level(218, 180),
      right: shot.level(262, 180),
      middle: shot.level(240, 180),
    };
  };
  const plain = await sides();
  expect(plain.right).toBeGreaterThan(plain.left + 80);
  await edit(page, (game) => {
    (game.scene!.find('Dome') as unknown as { flipX: boolean }).flipX = true;
  });
  const flipped = await sides();
  expect(flipped.right).toBeGreaterThan(flipped.left + 80);
  await edit(page, (game) => {
    game.scene!.find('Dome')!.rotation = Math.PI * 0.75;
  });
  const turned = await sides();
  expect(turned.right).toBeGreaterThan(turned.left + 80);
  // From above: the top is lit, so green points up.
  await edit(page, (game) => {
    game.scene!.find('Dome')!.rotation = 0;
    const lamp = game.scene!.find('PointLight')!;
    lamp.x = 240;
    lamp.y = 80;
  });
  const above = await shoot(page);
  expect(above.level(240, 158)).toBeGreaterThan(above.level(240, 202) + 60);
  // Off: one flat color again.
  await edit(page, (game, lights) => {
    game.scene!.find('Dome')!.behavior(lights.NormalMap)!.enabled = false;
  });
  const flat = await shoot(page);
  expect(flat.level(240, 202)).toBeGreaterThan(above.level(240, 202) + 40);
});

test('day and night tint the lit layers, through a snapshot', async ({ page }) => {
  await start(page, 'smooth', undefined, (game, lights) => {
    game.scene!.find('PointLight')!.visible = false;
    game.scene!.spawn(lights.DayNight, { hour: 12, dayLength: 24 });
  });
  expect((await shoot(page)).level(100, 100)).toBeGreaterThan(220);
  const moments = await page.evaluate(() => {
    const game = window.blacklight;
    const { DayNight } = window.blacklightLights;
    const names: string[] = [];
    game.scene!.find(DayNight)!.onMoment(({ name }) => names.push(name));
    const noon = game.scene!.snapshot();
    game.step(60 * 10);
    game.app.render();
    (window as unknown as { noon: unknown }).noon = noon;
    return names;
  });
  expect(moments).toEqual(['dusk', 'night']);
  const night = await shoot(page);
  expect(night.level(100, 100)).toBeLessThan(90);
  expect(night.at(600, 40)).toEqual([255, 255, 255]);
  await edit(page, (game) => game.scene!.restore((window as unknown as { noon: never }).noon));
  expect((await shoot(page)).level(100, 100)).toBeGreaterThan(220);
});

test('fallbacks: no shadows, then a tint only; the light count stays within the budget', async ({
  page,
}) => {
  await start(page, 'smooth', undefined, (game, lights) => {
    lights.lighting(game.scene!).quality = 'low';
  });
  const low = await shoot(page);
  expect(low.level(320, 180)).toBe(255);
  expect(low.level(470, 180)).toBeGreaterThan(120);
  expect((await stats(page)).shadowed).toBe(0);

  await edit(page, (game, lights) => {
    for (let i = 0; i < 40; i++)
      game.scene!.spawn(lights.PointLight, { x: i * 16, y: 300, radius: 30 });
    // Far outside the view: never counted.
    game.scene!.spawn(lights.PointLight, { x: 5000, y: 300, radius: 30, priority: 9 });
  });
  expect((await stats(page)).lights).toBe(12);

  await edit(page, (game, lights) => {
    lights.lighting(game.scene!).quality = 'tint';
  });
  const tint = await shoot(page);
  expect(tint.level(320, 180)).toBe(AMBIENT);
  expect(tint.at(40, 40)).toEqual([255, 255, 255]);
  expect(tint.at(600, 40)).toEqual([255, 255, 255]);

  await edit(page, (game, lights) => {
    lights.lighting(game.scene!).quality = 'high';
  });
  expect((await shoot(page)).level(320, 180)).toBe(255);
});

test('isometric ground: the light is an ellipse, blocks shade the ground behind them', async ({
  page,
}) => {
  await start(page, 'iso');
  await expect(page.locator('#game canvas')).toHaveScreenshot('lights-iso.png');
  const { x, y } = await page.evaluate(() => {
    const { scene } = window.blacklight;
    return scene!.find('PointLight')!.sceneTransform();
  });
  const shot = await shoot(page);
  // 70 to the left and 35 up are equally far on the ground.
  expect(Math.abs(shot.level(x - 70, y) - shot.level(x, y - 35))).toBeLessThanOrEqual(12);
});

test('lighting leaves with its scene and survives a lost WebGL context', async ({ page }) => {
  await start(page, 'smooth');
  await page.evaluate(async () => {
    const { renderer } = window.blacklight.app;
    const { gl } = renderer as unknown as { gl: WebGL2RenderingContext };
    const extension = gl.getExtension('WEBGL_lose_context')!;
    const restored = new Promise((done) =>
      window.blacklight.app.canvas.addEventListener('webglcontextrestored', done, { once: true }),
    );
    extension.loseContext();
    await new Promise((done) => setTimeout(done, 100));
    extension.restoreContext();
    await restored;
  });
  await edit(page, () => {});
  const shot = await shoot(page);
  expect(shot.level(320, 180)).toBe(255);
  expect(shot.level(470, 180)).toBeLessThan(AMBIENT + 6);
  errors = errors.filter((message) => !/context/i.test(message));

  const hooks = await page.evaluate(async () => {
    const game = window.blacklight;
    const runner = game.app.renderer.runners.prerender as unknown as { items: unknown[] };
    const before = runner.items.length;
    for (let i = 0; i < 3; i++) await game.goto('smooth' as never);
    return runner.items.length - before;
  });
  expect(hooks).toBe(0);
});

// `BLACKLIGHT_LIGHTS_BENCH=1 pnpm exec playwright test lights`: the numbers of docs/benchmarks.md.
test('benchmark: cost of a frame by number of lights', async ({ page }) => {
  test.skip(!process.env.BLACKLIGHT_LIGHTS_BENCH, 'set BLACKLIGHT_LIGHTS_BENCH=1 to measure');
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1920, height: 1080 });
  const gpu = await page.locator('#game canvas').evaluate(rendererScript);
  console.log(`[lights] ${gpu}`);
  for (const [look, lights, shadows] of [
    ['off', 0, false],
    ['smooth', 0, false],
    ['smooth', 8, true],
    ['smooth', 24, true],
    ['smooth', 64, true],
    ['smooth', 64, false],
    ['pixel', 24, true],
    ['pixel', 64, true],
  ] as const) {
    await start(page, 'bench', { look, lights, shadows });
    const { cpu, frame, stats } = await page.evaluate((lit) => {
      const game = window.blacklight;
      const { gl } = game.app.renderer as unknown as { gl: WebGL2RenderingContext };
      const pixel = new Uint8Array(4);
      const cpu: number[] = [];
      const frame: number[] = [];
      for (let i = 0; i < 180; i++) {
        const from = performance.now();
        game.step(1);
        game.app.render();
        const sent = performance.now();
        // Waits for the GPU: the frame is done when one of its pixels can be read.
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        if (i < 60) continue;
        cpu.push(sent - from);
        frame.push(performance.now() - from);
      }
      const median = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1]!;
      return {
        cpu: median(cpu),
        frame: median(frame),
        stats: lit ? { ...window.blacklightLights.lighting(game.scene!).stats } : undefined,
      };
    }, look !== 'off');
    // A frame that lights nothing is fast and means nothing.
    if (look !== 'off') expect(stats).toMatchObject({ views: 1, lights });
    const name = `${look}, ${lights} lights${lights && !shadows ? ' without shadows' : ''}`;
    console.log(
      `[lights] ${name}: frame ${frame.toFixed(1)} ms, JavaScript ${cpu.toFixed(1)} ms, ${JSON.stringify(stats)}`,
    );
  }
});

declare global {
  interface Window {
    blacklight: Game;
    blacklightLights: typeof Lights;
  }
}

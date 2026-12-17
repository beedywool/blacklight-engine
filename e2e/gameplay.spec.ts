// AI-01…05 and ACT-01…05 in the browser (e2e/fixtures/gameplay): an enemy watched through the debug
// overlay, a combo and an arena played with the keyboard, and a release build without the overlay.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Game, GameObject } from '@blacklight/core';
import { run, serve } from './server';
import { RENDERING_RETRIES } from './tiers';

test.describe.configure({ retries: RENDERING_RETRIES });

const fixture = resolve(import.meta.dirname, 'fixtures/gameplay');
const port = 5343;
let stop: (() => void) | undefined;
let errors: string[] = [];

test.beforeAll(async () => {
  stop = await serve(fixture, 'dev', port);
});
test.afterAll(() => stop?.());

async function open(page: Page, scene: string): Promise<void> {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/favicon|404/.test(message.text()))
      errors.push(message.text());
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`http://localhost:${port}/`);
  await expect(page.locator('#game')).toHaveAttribute('data-blacklight-state', 'running', {
    timeout: 60_000,
  });
  await page.waitForFunction(() => !!window.blacklight);
  await page.evaluate(async (name) => {
    window.blacklight.pause();
    await window.blacklight.goto(name as never);
  }, scene);
}
test.afterEach(() => expect(errors).toEqual([]));

const step = (page: Page, count: number) =>
  page.evaluate((n) => (window.blacklight as Game).step(n), count);

/** Plain fields of a behavior of the first object with that name. */
const read = (page: Page, name: string, behavior: string) =>
  page.evaluate(
    ([object, which]) => {
      const found = window.blacklight.scene!.findAll(object as never)[0] as GameObject;
      const b = found?.behavior(which as string) as unknown as Record<string, unknown>;
      if (!b) return undefined;
      const { state, sees, attacking, combo, health } = b;
      return { x: found.x, y: found.y, state, sees, attacking, combo, health };
    },
    [name, behavior],
  );

async function tap(page: Page, key: string, steps = 2): Promise<void> {
  await page.keyboard.down(key);
  await step(page, steps);
  await page.keyboard.up(key);
}

test('an enemy patrols, sees the player leave cover, and runs after them', async ({ page }) => {
  await open(page, 'watch');
  // The overlay comes from a chunk of its own.
  await page.waitForFunction(() =>
    window.blacklight.scene!.world.children.some((c) => c.label === 'blacklight-ai-debug'),
  );
  await step(page, 120);
  expect(await read(page, 'Guard', 'brain')).toMatchObject({ state: 'patrol', sees: false });
  await page.keyboard.down('ArrowLeft');
  await step(page, 60);
  await page.keyboard.up('ArrowLeft');
  await page.keyboard.down('ArrowUp');
  await step(page, 60);
  await page.keyboard.up('ArrowUp');
  // The guard comes back from the other end of its round.
  let seen = false;
  for (let i = 0; i < 60 && !seen; i++) {
    await step(page, 10);
    seen = (await read(page, 'Guard', 'brain'))!.state === 'chase';
  }
  expect(seen).toBe(true);
  // Its label says what it does now, above its head.
  const labels = await page.evaluate(() =>
    window.blacklight
      .scene!.world.children.find((c) => c.label === 'blacklight-ai-debug')!
      .children.map((c) => (c as { text?: string }).text),
  );
  expect(labels).toContain('chase');
  await page.keyboard.press('F9');
  const visible = await page.evaluate(
    () =>
      window.blacklight.scene!.world.children.find((c) => c.label === 'blacklight-ai-debug')!
        .visible,
  );
  expect(visible).toBe(false);
});

test('three presses make a combo that pushes the target', async ({ page }) => {
  await open(page, 'fight');
  await page.keyboard.down('ArrowRight');
  await step(page, 50);
  await page.keyboard.up('ArrowRight');
  const before = (await page.evaluate(
    () => window.blacklight.scene!.findAll('Dummy' as never).map((d) => d.x)[1],
  ))!;
  const attacks: unknown[] = [];
  for (let i = 0; i < 3; i++) {
    await tap(page, 'KeyX', 3);
    await step(page, 14);
    attacks.push((await read(page, 'Hero', 'fighter'))!.attacking);
  }
  expect(attacks).toEqual(['jab', 'cross', 'spin']);
  await step(page, 14);
  const after = await page.evaluate(() =>
    window.blacklight
      .scene!.findAll('Dummy' as never)
      .map((d) => [d.x, (d.behavior('fighter') as unknown as { health: number }).health]),
  );
  expect(after[1]![0]).toBeGreaterThan(before + 100);
  expect(after[1]![1]).toBe(24);
  await step(page, 40);
  await tap(page, 'Space', 8);
  const flying = await page.evaluate(
    () => window.blacklight.scene!.findAll('Seed' as never).filter((s) => s.visible).length,
  );
  expect(flying).toBe(5);
});

test('an arena is played with the keyboard, and a restored one goes on the same', async ({
  page,
}) => {
  await open(page, 'arena');
  await step(page, 60);
  await page.keyboard.down('ArrowRight');
  await step(page, 90);
  await page.keyboard.up('ArrowRight');
  for (let i = 0; i < 10; i++) {
    await tap(page, 'KeyX', 3);
    await step(page, 9);
  }
  const same = await page.evaluate(() => {
    const game = window.blacklight as Game;
    const scene = game.scene!;
    const text = () => JSON.stringify({ ...scene.snapshot(), memory: undefined });
    const saved = scene.snapshot();
    game.step(240);
    const first = text();
    scene.restore(saved);
    game.step(240);
    return first === text();
  });
  expect(same).toBe(true);
});

test('a release build does not contain the overlay', async () => {
  run('pnpm', ['build'], fixture);
  const dist = join(fixture, 'dist');
  const files = readdirSync(dist, { recursive: true, encoding: 'utf8' }).filter((f) =>
    /\.(js|html)$/.test(f),
  );
  expect(files.length).toBeGreaterThan(0);
  const code = files.map((f) => readFileSync(join(dist, f), 'utf8')).join('\n');
  expect(code).toContain('has no state');
  expect(code).not.toContain('blacklight-ai-debug');
});

// RPG-01 to RPG-07 and QST-01 to QST-04 (e2e/fixtures/rpg-kit): a small game played from its title to
// a save and back, with a simulated gamepad; the same menus by touch on a 360 px wide phone.
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Game } from '@blacklight/core';
import { serve } from './server';
import { RENDERING_RETRIES } from './tiers';

test.describe.configure({ retries: RENDERING_RETRIES });

const fixture = resolve(import.meta.dirname, 'fixtures/rpg-kit');
const PORT = 5394;
const PAD = { a: 0, b: 1, x: 2, lb: 4, rb: 5, start: 9, up: 12, down: 13, left: 14, right: 15 };
type Way = 'up' | 'down' | 'left' | 'right';

interface PageWindow {
  blacklight: Game;
  __pad: number[];
}
declare const window: PageWindow;

let stop: (() => void) | undefined;
test.beforeAll(async () => {
  stop = await serve(fixture, 'dev', PORT);
});
test.afterAll(() => stop?.());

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

async function open(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const buttons = new Array<number>(17).fill(0);
    window.__pad = buttons;
    navigator.getGamepads = () => [
      {
        index: 0,
        id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)',
        connected: true,
        mapping: 'standard',
        axes: [0, 0, 0, 0],
        buttons: buttons.map((value) => ({ value, pressed: value > 0.5, touched: value > 0 })),
        timestamp: performance.now(),
        vibrationActuator: null,
      } as unknown as Gamepad,
    ];
  });
  await start(page);
}
async function start(page: Page): Promise<void> {
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForFunction(() => window.blacklight?.scene?.name === 'title', undefined, {
    timeout: 60_000,
  });
}

/** Holds a pad button for two game steps. */
async function press(page: Page, button: number): Promise<void> {
  await page.evaluate(async (b) => {
    const steps = (n: number) =>
      new Promise<void>((done) => {
        const off = window.blacklight.events.on('step', () => {
          if (--n > 0) return;
          off();
          done();
        });
      });
    window.__pad[b] = 1;
    await steps(2);
    window.__pad[b] = 0;
    await steps(2);
  }, button);
}

/** Where the hero is, from what the save would hold. */
const place = (page: Page) =>
  page.evaluate(() => {
    const { map, column, row } = window.blacklight.state.get('rpg:place' as never) as unknown as {
      map: string;
      column: number;
      row: number;
    };
    return `${map} ${column},${row}`;
  });

/** Holds a direction until the hero is in a cell; through a door, it is in `then` afterwards. */
async function walk(page: Page, way: Way, to: string, then = to): Promise<void> {
  await page.evaluate(
    async ([button, goal]) => {
      const { blacklight, __pad } = window;
      const where = () => {
        const p = blacklight.state.get('rpg:place' as never) as unknown as Record<string, unknown>;
        return `${String(p.map)} ${String(p.column)},${String(p.row)}`;
      };
      __pad[button] = 1;
      await new Promise<void>((done) => {
        let left = 240;
        const off = blacklight.events.on('step', () => {
          if (where() !== goal && --left > 0) return;
          off();
          done();
        });
      });
      __pad[button] = 0;
    },
    [PAD[way], to] as const,
  );
  await expect.poll(() => place(page)).toBe(then);
  // To the middle of the cell: a press would be read once there.
  await page.waitForTimeout(250);
}

/** Something of the RPG, read from its state. */
const state = (page: Page, key: string) =>
  page.evaluate((k) => window.blacklight.state.get(k as never) as unknown, key);

const text = (page: Page) => page.locator('.rpgk-talk .bl-dialogue__text');
const focused = (page: Page) => page.locator('[data-bl-focused]');
const idle = (page: Page) => expect(page.locator('.rpgk-talk')).toHaveCount(0);

/** Reads a line, then goes on. */
async function read(page: Page, line: string): Promise<void> {
  await expect(text(page)).toContainText(line);
  await press(page, PAD.a); // the rest of the line at once
  await expect(page.locator('.bl-dialogue__next')).toBeVisible();
  await press(page, PAD.a);
  await expect(text(page).filter({ hasText: line })).toHaveCount(0);
}

const shot = (page: Page, name: string) =>
  process.env.RPGKIT_SHOTS
    ? page.screenshot({ path: `${process.env.RPGKIT_SHOTS}/rpgkit-${name}.png` })
    : undefined;

/** Nothing sticks out of the window, no text under 12 px, and buttons a finger can hit. */
async function checkLayout(page: Page): Promise<void> {
  const bad = await page.evaluate(() => {
    const out: string[] = [];
    for (const element of document.querySelectorAll<HTMLElement>(
      '.rpgk button, .rpgk p, .rpgk h3, .rpgk .bl-dialogue__box, .rpgk-panel__body',
    )) {
      const { left, right, width, height } = element.getBoundingClientRect();
      if (width === 0 || element.closest('.bl-tabs')) continue;
      const name = `${element.className} "${element.textContent?.slice(0, 20)}"`;
      if (left < -1 || right > innerWidth + 1) out.push(`${name} is cut`);
      const size = (width / element.offsetWidth) * parseFloat(getComputedStyle(element).fontSize);
      if (size < 12) out.push(`${name} has ${size} px text`);
      if (element.tagName === 'BUTTON' && height < 38) out.push(`${name} is ${height} px high`);
    }
    return out;
  });
  expect(bad).toEqual([]);
}

test('a game from its title to a save and back, with a gamepad', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await open(page);
  await press(page, PAD.a);
  await expect.poll(() => place(page).catch(() => '')).toBe('village 7,8');
  await page.waitForTimeout(800);
  await shot(page, 'village');

  // Someone to talk to, and a quest from an answer.
  await walk(page, 'up', 'village 7,5');
  await press(page, PAD.a);
  await expect(page.locator('.bl-dialogue__name')).toHaveText('Orla');
  await shot(page, 'talk');
  await checkLayout(page);
  await expect(text(page)).toContainText('Our bell');
  await press(page, PAD.a);
  await press(page, PAD.a);
  await expect(focused(page)).toHaveText('I will');
  await shot(page, 'choice');
  await press(page, PAD.down);
  await expect(focused(page)).toHaveText('Not today');
  await press(page, PAD.up);
  await press(page, PAD.a);
  await read(page, 'New quest: The bell of Low Fen');
  await idle(page);
  expect(await state(page, 'quest:bell')).toMatchObject({ status: 'active', step: 'find' });

  // A chest, once.
  await walk(page, 'right', 'village 10,5');
  await walk(page, 'down', 'village 10,7');
  await walk(page, 'right', 'village 14,7');
  await press(page, PAD.a);
  await read(page, 'Got Tonic ×2.');
  await idle(page);
  await shot(page, 'chest');
  await press(page, PAD.a);
  await read(page, 'It is empty.');
  await idle(page);
  expect(await state(page, 'rpg:bag')).toEqual({ tonic: 3 });

  // The stall: a billhook, then wear it from the menu.
  await walk(page, 'left', 'village 12,7');
  await press(page, PAD.up);
  await press(page, PAD.a);
  await read(page, 'Blades, boots and bottles.');
  await expect(page.locator('.rpgk-panel h2')).toHaveText("Brom's stall");
  await press(page, PAD.down);
  await expect(focused(page)).toContainText('Billhook');
  await shot(page, 'shop');
  await checkLayout(page);
  await press(page, PAD.a);
  await expect(focused(page)).toContainText('Buy for 45 coins');
  await press(page, PAD.a);
  await expect(page.locator('.rpgk-note')).toHaveText('Here you are.');
  await press(page, PAD.b);
  await idle(page);
  expect(await state(page, 'rpg:money')).toBe(15);
  await press(page, PAD.start);
  await press(page, PAD.rb);
  await expect(focused(page)).toContainText('Weapon');
  await press(page, PAD.a);
  await expect(focused(page)).toContainText('Billhook');
  await expect(page.locator('.rpgk-up')).toContainText('21');
  await shot(page, 'equip');
  await checkLayout(page);
  await press(page, PAD.a);
  await expect(focused(page)).toContainText('Billhook');
  await press(page, PAD.rb);
  await shot(page, 'party');
  await press(page, PAD.rb);
  await expect(page.locator('.rpgk-steps')).toContainText('Find the bell in the old cellar.');
  await shot(page, 'journal');
  await press(page, PAD.b);
  await idle(page);

  // Through the door; a battle on the way to the bell.
  await walk(page, 'down', 'village 12,8');
  await walk(page, 'left', 'village 7,8');
  await walk(page, 'up', 'village 7,5');
  await walk(page, 'left', 'village 4,5');
  await walk(page, 'up', 'village 4,3', 'cellar 4,5');
  await page.waitForTimeout(700);
  await walk(page, 'right', 'cellar 6,5');
  await walk(page, 'up', 'cellar 6,2');
  await read(page, 'Something flutters');
  await expect(page.locator('.rpg-battle')).toBeVisible();
  await shot(page, 'battle');
  for (let i = 0; i < 200 && (await page.locator('.rpg-battle').count()) > 0; i++)
    await press(page, PAD.a);
  await read(page, 'Noor reaches level 2.');
  await idle(page);
  expect(await state(page, 'event:cellar/moth')).toBe(true);
  expect(await state(page, 'rpg:money')).toBe(25);
  await walk(page, 'right', 'cellar 8,2');
  await press(page, PAD.up);
  await press(page, PAD.a);
  await read(page, 'Got Fen bell.');
  await idle(page);
  expect(await state(page, 'quest:bell')).toMatchObject({ step: 'return' });

  // Back through the door, and the end of the quest.
  await walk(page, 'down', 'cellar 8,5');
  await walk(page, 'left', 'cellar 4,5');
  await walk(page, 'down', 'cellar 4,6', 'village 4,4');
  await page.waitForTimeout(700);
  await walk(page, 'down', 'village 4,5');
  await walk(page, 'right', 'village 7,5');
  await press(page, PAD.up);
  await press(page, PAD.a);
  await read(page, 'You found it!');
  await read(page, 'Gave Fen bell.');
  await read(page, 'Quest completed');
  await idle(page);
  const rewarded = await state(page, 'rpg:money');
  expect(rewarded).toBe(65);
  await press(page, PAD.a);
  await read(page, 'Listen. That is our bell.');
  await idle(page);
  expect(await state(page, 'rpg:money')).toBe(65);

  // Save from the lamp, which heals first.
  await walk(page, 'right', 'village 9,5');
  await press(page, PAD.down);
  await press(page, PAD.a);
  await read(page, 'Everyone is rested.');
  await expect(page.locator('[data-slot]')).toHaveCount(4);
  await press(page, PAD.a);
  await expect(page.locator('[data-slot="1"]')).toContainText('Low Fen');
  await expect(page.locator('[data-slot="1"]')).toContainText('Noor');
  await shot(page, 'save');
  const before = await page.evaluate(() => window.blacklight.state.entries());

  // Another visit.
  await start(page);
  await press(page, PAD.x);
  await expect(page.locator('[data-slot="1"]')).toBeVisible();
  while (!(await focused(page).textContent())?.includes('Slot 1')) await press(page, PAD.down);
  await press(page, PAD.a);
  await expect(focused(page)).toHaveText('Load');
  await press(page, PAD.a);
  await expect.poll(() => place(page).catch(() => '')).toBe('village 9,5');
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => window.blacklight.state.entries())).toEqual(before);
  await walk(page, 'right', 'village 10,5');
  await walk(page, 'down', 'village 10,7');
  await walk(page, 'right', 'village 14,7');
  await press(page, PAD.a);
  await read(page, 'It is empty.');
  await idle(page);
  expect(errors).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });

  test('walks, talks, shops and reads the menus with a finger', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await open(page);
    await page.evaluate(() => window.blacklight.goto('village' as never));
    await expect.poll(() => place(page).catch(() => '')).toBe('village 7,8');
    await page.waitForTimeout(300);
    /** Taps a cell of the map. */
    const tap = async (column: number, row: number) => {
      const at = await page.evaluate(
        ([c, r]) => {
          const { scene, viewport, app } = window.blacklight;
          const { x, y } = scene!.camera.toScreen({ x: c * 32 + 16, y: r * 32 + 16 });
          const box = app.canvas.getBoundingClientRect();
          return {
            x: box.left + viewport.originX + x * viewport.scale,
            y: box.top + viewport.originY + y * viewport.scale,
          };
        },
        [column, row] as const,
      );
      await page.touchscreen.tap(at.x, at.y);
    };
    await tap(7, 4);
    await expect(page.locator('.bl-dialogue__name')).toHaveText('Orla', { timeout: 10_000 });
    await shot(page, 'phone-talk');
    await checkLayout(page);
    await page.locator('.bl-dialogue__box').tap();
    await expect(page.locator('.bl-dialogue__next')).toBeVisible();
    await page.locator('.bl-dialogue__box').tap();
    await expect(page.locator('.bl-dialogue__choice')).toHaveCount(2);
    await shot(page, 'phone-choice');
    await checkLayout(page);
    await page.locator('.bl-dialogue__choice').first().tap();
    await expect(text(page)).toContainText('New quest');
    while ((await page.locator('.rpgk-talk').count()) > 0)
      await page
        .locator('.bl-dialogue__box')
        .tap({ timeout: 1000 })
        .catch(() => {});

    await tap(12, 6);
    await expect(text(page)).toContainText('Blades', { timeout: 10_000 });
    while ((await page.locator('.rpgk-panel').count()) === 0)
      await page
        .locator('.bl-dialogue__box')
        .tap({ timeout: 1000 })
        .catch(() => {});
    await page.locator('[data-item="tonic"]').tap();
    await page.getByRole('button', { name: 'One more' }).tap();
    await shot(page, 'phone-shop');
    await checkLayout(page);
    await page.locator('[data-deal]').tap();
    await expect(page.locator('.rpgk-note')).toHaveText('Here you are.');
    await page.getByRole('button', { name: 'Close' }).tap();
    await idle(page);

    await page.locator('.rpgk-hud__menu').tap();
    for (const name of ['Items', 'Equipment', 'Party', 'Journal', 'Save']) {
      await page.getByRole('tab', { name }).tap();
      await expect(page.locator(`[data-page="${name.toLowerCase()}"]`)).toBeVisible();
      await page.waitForTimeout(150);
      await shot(page, `phone-${name.toLowerCase()}`);
      await checkLayout(page);
    }
    await page.getByRole('button', { name: 'Close' }).tap();
    await idle(page);
    expect(errors).toEqual([]);
  });
});

// BTL-01 to BTL-09 (e2e/fixtures/rpg-battle): battles played in the page with a simulated gamepad,
// the keyboard, the mouse and touch, at phone and desktop sizes; a duel of two pages through the
// relay; and the recorded battle on every JavaScript engine this machine has.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, test, webkit, type Page } from '@playwright/test';
import type { Game } from '@blacklight/core';
import type { BattleResult } from '@blacklight/rpg/battle';
import type { Duel } from '@blacklight/rpg/online';
import type { TacticsView } from '@blacklight/rpg/ui';
import { startRelay, type RelayServer } from '../servers/relay/src/index';
import recorded from './fixtures/rpg-battle/recorded.json' with { type: 'json' };
import { serve } from './server';
import { RENDERING_RETRIES } from './tiers';

test.describe.configure({ retries: RENDERING_RETRIES });

const fixture = resolve(import.meta.dirname, 'fixtures/rpg-battle');
const PORT = 5391;
const RELAY_PORT = 5392;
const PAD = { a: 0, b: 1, up: 12, down: 13, left: 14, right: 15 };

interface PageWindow {
  blacklight: Game & { scene: { tactics?: TacticsView } };
  battleResult?: BattleResult;
  battleEvents?: string[];
  replayResult(): { recorded: number[]; many: number[] };
  duelState: { status: string; room?: string; error?: string; duel?: Duel; checksums: number[] };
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

async function open(page: Page, query = '', scene?: string): Promise<void> {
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
  await page.goto(`http://localhost:${PORT}/${query}`);
  await page.waitForFunction(() => window.blacklight?.scene !== undefined, undefined, {
    timeout: 60_000,
  });
  if (scene) await page.evaluate((name) => window.blacklight.goto(name as never), scene);
}

/** Holds a pad button for one game step. */
async function press(page: Page, button: number): Promise<void> {
  await page.evaluate(async (b) => {
    const step = () =>
      new Promise<void>((done) => {
        const off = window.blacklight.events.on('step', () => {
          off();
          done();
        });
      });
    window.__pad[b] = 1;
    await step();
    await step();
    window.__pad[b] = 0;
    await step();
    await step();
  }, button);
}

const entry = (page: Page, label: string) =>
  page.locator('.rpg-menu__entry', { hasText: label }).first();
const tactics = <T>(page: Page, read: (view: TacticsView) => T) =>
  page.evaluate(`(${read.toString()})(window.blacklight.scene.tactics)`) as Promise<T>;

/** Nothing sticks out of the window, and no text is smaller than 12 px. */
async function checkLayout(page: Page): Promise<void> {
  const bad = await page.evaluate(() => {
    const out: string[] = [];
    for (const element of document.querySelectorAll<HTMLElement>(
      '.rpg-card, .rpg-menu__entry, .rpg-menu__back, .rpg-message, .rpg-row .rpg-spot',
    )) {
      const { left, right, top, bottom, width } = element.getBoundingClientRect();
      if (width === 0) continue;
      const name = `${element.className} "${element.textContent?.slice(0, 20)}"`;
      if (left < -1 || top < -1 || right > innerWidth + 1 || bottom > innerHeight + 1)
        out.push(`${name} is cut`);
      const size = (width / element.offsetWidth) * parseFloat(getComputedStyle(element).fontSize);
      if (size < 12) out.push(`${name} has ${size} px text`);
    }
    return out;
  });
  expect(bad).toEqual([]);
}

test('a whole battle with a gamepad, ending on the rewards', async ({ page }) => {
  const errors = collectErrors(page);
  await open(page, '?speed=6&foes=moth,moth');
  await expect(entry(page, 'ATTACK')).toHaveAttribute('data-bl-focused', '');
  // Ilse is the fastest. Down, down: the items; back; then an attack on the second moth.
  await press(page, PAD.down);
  await press(page, PAD.down);
  await press(page, PAD.a);
  await expect(entry(page, 'Potion')).toBeVisible();
  await press(page, PAD.b);
  await press(page, PAD.up);
  await press(page, PAD.up);
  await press(page, PAD.a);
  await expect(page.locator('.rpg-spot--aimed')).toHaveAttribute('data-unit', 'moth-1');
  await press(page, PAD.right);
  await expect(page.locator('.rpg-spot--aimed')).toHaveAttribute('data-unit', 'moth-2');
  await press(page, PAD.a);
  await expect(page.locator('.rpg-mark').first()).toBeVisible();
  const summary = page.locator('.rpg-summary');
  const ended = () => page.evaluate(() => window.battleEvents!.includes('end'));
  for (let i = 0; i < 200 && !(await ended()); i++) await press(page, PAD.a);
  await expect(summary).toContainText('VICTORY');
  await expect(summary).toContainText('+24');
  await expect(async () => {
    await press(page, PAD.a);
    expect(await page.evaluate(() => window.battleResult?.outcome)).toBe('won');
  }).toPass();
  await expect(page.locator('.rpg-battle')).toHaveCount(0);
  expect(await page.evaluate(() => window.battleEvents)).toContain('defeated');
  expect(errors).toEqual([]);
});

test('mouse: a skill on a weakness gives one more turn', async ({ page }) => {
  const errors = collectErrors(page);
  await open(page, '?speed=3&party=noor&foes=moth,golem');
  await entry(page, 'SKILL').click();
  await entry(page, 'Ember').click();
  // The banner is short at this speed: looked for on every frame, `expect` retries less often.
  const banner = page.waitForFunction(() =>
    document.querySelector('.rpg-banner')?.textContent?.includes('ONE MORE'),
  );
  await page.locator('[data-unit="moth"]').click();
  await banner;
  await expect(entry(page, 'ATTACK')).toBeVisible();
  await expect(page.locator('.rpg-card')).toContainText('20');
  expect(errors).toEqual([]);
});

for (const [name, width, height] of [
  ['phone', 360, 740],
  ['phone on its side', 740, 360],
  ['desktop', 1920, 1080],
] as const)
  test(`every screen fits a ${name} (${width}x${height})`, async ({ browser }) => {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 1000 });
    const errors = collectErrors(page);
    for (const view of ['party', 'first-person']) {
      await open(page, `?view=${view}`);
      await expect(entry(page, 'ATTACK')).toBeVisible();
      await page.waitForTimeout(400);
      await checkLayout(page);
      if (width < 1000) await entry(page, 'SKILL').tap();
      else await entry(page, 'SKILL').click();
      await page.waitForTimeout(400);
      await checkLayout(page);
    }
    await open(page, '', 'ridge');
    await page.waitForFunction(() => window.blacklight.scene.tactics?.hud.mode === 'select');
    await page.waitForTimeout(400);
    await checkLayout(page);
    expect(errors).toEqual([]);
    await page.close();
  });

test('tactics: walk, take it back, walk and attack, with a gamepad', async ({ page }) => {
  const errors = collectErrors(page);
  await open(page, '?speed=6', 'ridge');
  await page.waitForFunction(() => window.blacklight.scene.tactics?.hud.mode === 'select');
  await press(page, PAD.a);
  expect(await tactics(page, (v) => v.hud.mode)).toBe('move');
  await press(page, PAD.right);
  await press(page, PAD.right);
  await press(page, PAD.a);
  await expect(entry(page, 'WAIT')).toBeVisible();
  // Nothing is played before the command: the walk can be taken back.
  expect(await tactics(page, (v) => v.battle.unit('noor').cell)).toEqual({ column: 1, row: 3 });
  await press(page, PAD.b);
  expect(await tactics(page, (v) => v.hud.mode)).toBe('move');
  await press(page, PAD.right);
  await press(page, PAD.right);
  await press(page, PAD.a);
  await expect(entry(page, 'SKILL')).toHaveAttribute('data-bl-focused', '');
  await press(page, PAD.a);
  // Ember reaches 3 cells, over the rock.
  await press(page, PAD.a);
  expect(await tactics(page, (v) => [...v.hud.targets])).toEqual(['moth-1']);
  await expect(page.locator('.rpg-forecast')).toContainText('WEAK');
  await press(page, PAD.a);
  await page.waitForFunction(() => window.blacklight.scene.tactics?.hud.mode === 'select');
  expect(await tactics(page, (v) => v.battle.log.actions.map((a) => a.type))).toEqual([
    'move',
    'skill',
  ]);
  expect(errors).toEqual([]);
});

for (const query of ['', '&iso'])
  test(`tactics: the mouse finds its cells on ${query ? 'an isometric' : 'an orthogonal'} map`, async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await open(page, `?speed=6${query}`, 'ridge');
    await page.waitForFunction(() => window.blacklight.scene.tactics?.hud.mode === 'select');
    // The camera settles first.
    await page.waitForTimeout(600);
    const click = async (column: number, row: number) => {
      const at = await page.evaluate(
        ([c, r]) => {
          const { map } = window.blacklight.scene.tactics!;
          const { x, y } = map.cellToScreen(c!, r!);
          const { scale, originX, originY } = window.blacklight.viewport;
          return { x: originX + x * scale, y: originY + y * scale };
        },
        [column, row],
      );
      await page.mouse.move(at.x, at.y, { steps: 3 });
      await page.mouse.click(at.x, at.y, { delay: 60 });
    };
    await click(2, 4);
    await expect.poll(() => tactics(page, (v) => v.hud.unit)).toBe('tam');
    await click(4, 4);
    await expect(entry(page, 'WAIT')).toBeVisible();
    await entry(page, 'WAIT').click();
    await expect
      .poll(() => tactics(page, (v) => v.battle.unit('tam').cell))
      .toEqual({ column: 4, row: 4 });
    await page.getByText('END TURN').click();
    await entry(page, 'END TURN').click();
    await page.waitForFunction(() => window.blacklight.scene.tactics!.battle.state.round > 1);
    expect(errors).toEqual([]);
  });

test('tactics: a snapshot brings back the battle and the figures', async ({ page }) => {
  const errors = collectErrors(page);
  await open(page, '?speed=6', 'ridge');
  await page.waitForFunction(() => window.blacklight.scene.tactics?.hud.mode === 'select');
  const same = await page.evaluate(async () => {
    const { scene } = window.blacklight;
    const view = scene.tactics!;
    const before = view.battle.checksum();
    const snapshot = scene.snapshot();
    view.endPhase();
    await new Promise<void>((done) => {
      const timer = setInterval(() => {
        if (view.battle.state.round < 2 || view.hud.mode !== 'select') return;
        clearInterval(timer);
        done();
      }, 50);
    });
    const moved = view.battle.checksum() !== before;
    scene.restore(snapshot);
    window.blacklight.step(3);
    const { battle, map } = view;
    const placed = battle.state.units.every((unit) => {
      const at = map.cellToScene(unit.cell!.column, unit.cell!.row);
      const figure = view.figure(unit.id)!;
      return Math.hypot(figure.x - at.x, figure.y - at.y) < 1;
    });
    return { moved, back: battle.checksum() === before, placed, mode: view.hud.mode };
  });
  expect(same).toEqual({ moved: true, back: true, placed: true, mode: 'select' });
  // And it still plays.
  await press(page, PAD.a);
  expect(await tactics(page, (v) => v.hud.mode)).toBe('move');
  expect(errors).toEqual([]);
});

test.describe('engines', () => {
  const run = async (page: Page) => {
    await open(page);
    return page.evaluate(() => window.replayResult());
  };
  let chromium: { recorded: number[]; many: number[] };

  test('Chromium replays the recorded battle', async ({ page }) => {
    chromium = await run(page);
    expect(chromium.recorded).toEqual(recorded.checksums);
    expect(chromium.many).toHaveLength(60);
  });

  test('WebKit (JavaScriptCore) gives the checksums of V8', async ({ page }) => {
    const browser = await webkit
      .launch({ executablePath: webkit.executablePath() })
      .catch((error: unknown) => {
        if (/missing dependencies|Executable doesn't exist/i.test(String(error))) return undefined;
        throw error;
      });
    test.skip(!browser, 'WebKit cannot start on this machine.');
    const other = await browser!.newPage();
    const result = await run(other);
    await browser!.close();
    expect(result.recorded).toEqual(recorded.checksums);
    expect(result).toEqual(await run(page));
  });

  test('Bun (JavaScriptCore) gives the checksums of V8', async ({ page }) => {
    const bun = spawnSync('bun', ['scripts/replay.ts'], { cwd: fixture, encoding: 'utf8' });
    test.skip(bun.error !== undefined, 'Bun is not installed.');
    expect(bun.status, bun.stderr).toBe(0);
    expect(JSON.parse(bun.stdout.trim().split('\n').at(-1)!)).toEqual(await run(page));
  });
});

test.describe('duel through the relay', () => {
  let relay: RelayServer;
  test.beforeAll(async () => {
    relay = await startRelay({ port: RELAY_PORT, host: '127.0.0.1' });
  });
  test.afterAll(() => relay.close());

  test('two pages play the same battle, and a player who leaves loses', async ({ browser }) => {
    const pages: Page[] = [];
    const errors: string[][] = [];
    const join = async (query: string) => {
      const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
      errors.push(collectErrors(page));
      pages.push(page);
      await open(page, `?relay=ws://127.0.0.1:${RELAY_PORT}${query}`, 'duel');
      return page;
    };
    const host = await join('');
    const code = await host.waitForFunction(() => window.duelState?.room);
    const guest = await join(`&room=${String(await code.jsonValue())}`);
    for (const page of pages)
      await page.waitForFunction(() => window.duelState.status === 'playing');

    // Both commands of the host are in; the guest's game does not know them.
    for (let i = 0; i < 2; i++) {
      await entry(host, 'ATTACK').click();
      await host.locator('[data-unit^="2:"]').first().click();
    }
    await expect(host.locator('.rpg-message')).toContainText('Waiting for the other player');
    expect(await guest.evaluate(() => window.duelState.duel!.battle.state.commands)).toEqual([]);
    for (let i = 0; i < 2; i++) await entry(guest, 'GUARD').click();
    for (const page of pages) await expect(entry(page, 'ATTACK')).toBeVisible();
    const sums = () => Promise.all(pages.map((p) => p.evaluate(() => window.duelState.checksums)));
    await expect
      .poll(async () => {
        const [a, b] = await sums();
        return a!.length > 4 && JSON.stringify(a) === JSON.stringify(b);
      })
      .toBe(true);

    await guest.close();
    await expect(host.locator('.rpg-summary')).toContainText('VICTORY');
    await expect(host.locator('.rpg-summary')).toContainText('A player left.');
    expect(errors.flat()).toEqual([]);
    await host.close();
  });
});

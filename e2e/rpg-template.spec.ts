// RPG-08 and the template half of ISO-06: templates/rpg played from its title to the end of the
// quest with a simulated gamepad, both battles won, saved and loaded; then with a finger on a phone
// held both ways. The same run goes against the dev server and the release web build.
import { resolve } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { test } from './fast-clock';
import type { Cell, Game } from '@blacklight/core';
import type { TacticsView } from '@blacklight/rpg/ui';
import type { App } from 'vue';
import { run, serve } from './server';
import { RENDERING_RETRIES } from './tiers';

test.describe.configure({ retries: RENDERING_RETRIES });

const template = resolve(import.meta.dirname, '../templates/rpg');
const SERVERS = { dev: 5395, preview: 5396 } as const;
const PAD = { a: 0, b: 1, lb: 4, rb: 5, start: 9, up: 12, down: 13, left: 14, right: 15 };
type Way = 'up' | 'down' | 'left' | 'right';

interface PageWindow {
  blacklight: Game;
  __pad: number[];
  /** Runs steps of the game, then resolves. */
  __steps(count: number): Promise<void>;
  __view(): TacticsView | undefined;
}
declare const window: PageWindow;

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    // Full Chrome asks for /favicon.ico, which a game does not have.
    if (message.type() === 'error' && !message.location().url.endsWith('/favicon.ico'))
      errors.push(message.text());
    if (message.type() === 'warning' && message.text().includes('[blacklight]'))
      errors.push(message.text());
  });
  return errors;
}

/** Opens the title screen, with a gamepad the test holds. */
async function open(page: Page, port: number, language = 'en'): Promise<void> {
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
    window.__steps = (count) =>
      new Promise<void>((done) => {
        const off = window.blacklight.events.on('step', () => {
          if (--count > 0) return;
          off();
          done();
        });
      });
    window.__view = () =>
      [...window.blacklight.scene!.objects].find((o) => 'battle' in o && 'hud' in o) as
        TacticsView | undefined;
  });
  await visit(page, port);
  await expect(page.locator('.title__name')).toHaveText(
    language === 'fr' ? 'Là où dort le vent' : 'Where the Wind Sleeps',
  );
}
async function visit(page: Page, port: number): Promise<void> {
  await page.goto(`http://localhost:${port}/`);
  await page.waitForFunction(
    () => {
      // Only the dev server puts the game on `window`; in a release, the UI's Vue app has it.
      const root = [...document.querySelectorAll('#game, #game *')].find((e) => '__vue_app__' in e);
      const app = (root as { __vue_app__?: App } | undefined)?.__vue_app__;
      window.blacklight ??= app?._context.provides['blacklight:game'] as Game;
      return window.blacklight?.scene?.name === 'title';
    },
    undefined,
    { timeout: 60_000 },
  );
  await expect(page.locator('.title__menu')).toBeVisible();
}

/** Holds a pad button for two game steps. */
async function press(page: Page, button: number): Promise<void> {
  await page.evaluate(async (b) => {
    window.__pad[b] = 1;
    await window.__steps(2);
    window.__pad[b] = 0;
    await window.__steps(2);
  }, button);
}

/** Something of the progress, as a save would hold it. */
const state = (page: Page, key: string) =>
  page.evaluate((k) => window.blacklight.state.get(k as never) as unknown, key);
const place = async (page: Page) => {
  const at = (await state(page, 'rpg:place')) as
    { map: string; column: number; row: number } | undefined;
  return at ? `${at.map} ${at.column},${at.row}` : '';
};
/** On a map, and able to walk. */
async function arrive(page: Page, at: string): Promise<void> {
  await expect.poll(() => place(page), { timeout: 20_000 }).toBe(at);
  // The end of the transition.
  await page.evaluate(() => window.__steps(45));
}

/** Holds a direction until the hero is in a cell; through a door, it is in `then` afterwards. */
async function walk(page: Page, way: Way, cell: string): Promise<void> {
  await page.evaluate(
    async ([button, goal]) => {
      const where = () => {
        const p = window.blacklight.state.get('rpg:place' as never) as unknown as Cell;
        return `${p.column},${p.row}`;
      };
      window.__pad[button] = 1;
      for (let left = 300; where() !== goal && left > 0; left--) await window.__steps(1);
      window.__pad[button] = 0;
      // To the middle of the cell: a press is read once there.
      await window.__steps(14);
    },
    [PAD[way], cell] as const,
  );
  expect((await place(page)).split(' ')[1]).toBe(cell);
}

/** Steps on the cell of a door, then waits for the other map. */
async function cross(page: Page, way: Way, to: string): Promise<void> {
  await stepOnce(page, way);
  await arrive(page, to);
}
/** One step: the direction is let go as soon as the hero leaves the cell. */
async function stepOnce(page: Page, way: Way): Promise<void> {
  await page.evaluate(async (button) => {
    const where = () => JSON.stringify(window.blacklight.state.get('rpg:place' as never));
    const from = where();
    window.__pad[button] = 1;
    for (let left = 120; where() === from && left > 0; left--) await window.__steps(1);
    window.__pad[button] = 0;
  }, PAD[way]);
}

const text = (page: Page) => page.locator('.rpgk-talk .bl-dialogue__text');
const focused = (page: Page) => page.locator('[data-bl-focused]');
const idle = (page: Page) => expect(page.locator('.rpgk-talk')).toHaveCount(0);
/** Reads a line, then goes on. */
async function read(page: Page, line: string): Promise<void> {
  await expect(text(page)).toContainText(line, { timeout: 15_000 });
  const end = page.locator('.bl-dialogue__next');
  await expect(end).toBeVisible();
  await press(page, PAD.a);
  await expect(text(page).filter({ hasText: line })).toHaveCount(0);
}
/** Reads everything there is to read. */
async function readAll(page: Page): Promise<void> {
  // `null` while the script does something else (a fade, a walk), `undefined` at its end.
  const line = () =>
    page.evaluate(() => {
      const box = document.querySelector('.rpgk-talk .bl-dialogue__text');
      return box?.textContent?.trim() ?? (window.blacklight.input.blocked ? null : undefined);
    });
  for (let now = await line(); now !== undefined; now = await line()) {
    if (now) await read(page, now);
    // The next line, or the end: a press in between would start the same talk again.
    await page.evaluate(() => window.__steps(20));
  }
  await idle(page);
}

const shot = (page: Page, name: string) => {
  const { RPGTPL_SHOTS: folder } = process.env;
  const { width, height } = page.viewportSize()!;
  return folder
    ? page.screenshot({ path: `${folder}/rpgtpl-${width}x${height}-${name}.png` })
    : undefined;
};

/** Nothing sticks out of the window, no text under 12 px, and buttons a finger can hit. */
async function checkLayout(page: Page): Promise<void> {
  const bad = await page.evaluate(() => {
    const out: string[] = [];
    for (const element of document.querySelectorAll<HTMLElement>(
      '.title h1, .title li, .rpgk button, .rpgk p, .rpgk h3, .rpgk .bl-dialogue__box, .rpg-menu button, .rpg-party *',
    )) {
      const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
      if (width === 0 || element.closest('.bl-tabs')) continue;
      const name = `${element.className} "${element.textContent?.slice(0, 20)}"`;
      if (left < -1 || right > innerWidth + 1) out.push(`${name} is cut`);
      if (element.closest('.title') && (top < -1 || bottom > innerHeight + 1))
        out.push(`${name} is cut`);
      const size = (width / element.offsetWidth) * parseFloat(getComputedStyle(element).fontSize);
      if (element.childElementCount === 0 && element.textContent && size < 11)
        out.push(`${name} has ${size} px text`);
      if (element.tagName === 'BUTTON' && height < 38) out.push(`${name} is ${height} px high`);
    }
    return out;
  });
  expect(bad).toEqual([]);
}

/** Wins the battle face to face: skills while there are points, else plain attacks. */
async function fight(page: Page): Promise<void> {
  await expect(page.locator('.rpg-battle')).toBeVisible();
  await expect(page.locator('.rpg-menu button').first()).toBeVisible({ timeout: 15_000 });
  await shot(page, 'battle');
  await checkLayout(page);
  for (let i = 0; i < 400 && (await page.locator('.rpg-battle').count()) > 0; i++)
    await press(page, PAD.a);
  await expect(page.locator('.rpg-battle')).toHaveCount(0);
}

/** What a careful player would do now on the board, from what the battle says is possible. */
const planTurn = (page: Page) =>
  page.evaluate(() => {
    const { battle } = window.__view()!;
    const range = (id: string) => [{ ...battle.unit(id).cell! }, ...battle.moveRange(id)];
    for (const unit of battle.units('party')) {
      if (unit.hp <= 0 || !battle.upcoming(9).includes(unit.id)) continue;
      const commands = [
        ...unit.skills
          .filter((s) => battle.data.skills[s]!.target === 'enemy')
          .map((skill) => ({ type: 'skill' as const, skill })),
        { type: 'attack' as const },
      ].filter((c) => !battle.checkCommand(unit.id, c));
      for (const command of commands)
        for (const cell of range(unit.id)) {
          const target = battle
            .targets(unit.id, command, cell)
            .sort((a, b) => battle.unit(a).hp - battle.unit(b).hp)[0];
          if (target) return { unit: unit.id, from: unit.cell!, to: cell, command, target };
        }
      const foes = battle.units('enemies').filter((u) => u.hp > 0);
      const far = (c: Cell) =>
        Math.min(
          ...foes.map((f) => Math.abs(f.cell!.column - c.column) + Math.abs(f.cell!.row - c.row)),
        );
      const to = range(unit.id).sort((a, b) => far(a) - far(b))[0]!;
      return { unit: unit.id, from: unit.cell!, to, command: undefined, target: undefined };
    }
    return undefined;
  });

const hud = (page: Page) =>
  page.evaluate(() => {
    const view = window.__view();
    return view && { mode: view.hud.mode, cursor: { ...view.hud.cursor }, unit: view.hud.unit };
  });
/** Moves the cursor of the board with the directions. */
async function point(page: Page, to: Cell): Promise<void> {
  for (let i = 0; i < 40; i++) {
    const { column, row } = (await hud(page))!.cursor;
    if (column === to.column && row === to.row) return;
    const way =
      column < to.column ? 'right' : column > to.column ? 'left' : row < to.row ? 'down' : 'up';
    await press(page, PAD[way]);
  }
  throw new Error(`The cursor did not reach ${to.column},${to.row}.`);
}
/** Focuses an entry of the command menu and confirms. */
async function pick(page: Page, key: string): Promise<void> {
  const entry = page.locator(`.rpg-menu [data-key="${key}"]`);
  await expect(entry).toBeVisible();
  for (let i = 0; i < 12 && (await focused(page).getAttribute('data-key')) !== key; i++)
    await press(page, PAD.down);
  await press(page, PAD.a);
}

/** Wins the battle on the isometric board, with the pad alone. */
async function fightOnBoard(page: Page): Promise<void> {
  const waiting = () =>
    page.waitForFunction(() => ['select', 'over', undefined].includes(window.__view()?.hud.mode), {
      timeout: 60_000,
    });
  for (let turn = 0; turn < 60; turn++) {
    await waiting();
    if ((await hud(page))?.mode !== 'select') break;
    const plan = await planTurn(page);
    if (!plan) throw new Error('Nobody can play, and the battle is not over.');
    await point(page, plan.from);
    await press(page, PAD.a);
    expect((await hud(page))!.mode).toBe('move');
    if (turn === 0) await shot(page, 'board-move');
    await point(page, plan.to);
    await press(page, PAD.a);
    await expect.poll(async () => (await hud(page))!.mode).toBe('menu');
    if (!plan.command || !plan.target) {
      await pick(page, 'wait');
      continue;
    }
    if (plan.command.type === 'skill') await pick(page, 'skills');
    await pick(page, plan.command.type === 'skill' ? plan.command.skill : 'attack');
    const target = plan.target;
    await expect.poll(async () => (await hud(page))!.mode).toBe('target');
    const at = await page.evaluate((id) => window.__view()!.battle.unit(id).cell!, target);
    for (let i = 0; i < 8; i++) {
      const { cursor } = (await hud(page))!;
      if (cursor.column === at.column && cursor.row === at.row) break;
      await press(page, PAD.rb);
    }
    if (turn < 4) await shot(page, 'board-target');
    await press(page, PAD.a);
  }
  const outcome = await page.evaluate(() => window.__view()?.battle.result?.outcome);
  expect(outcome).toBe('won');
  await shot(page, 'board-won');
  await press(page, PAD.a);
}

/** Goes on by touch until the talk ends, asks something or leads to a battle. */
async function tapThrough(page: Page): Promise<void> {
  for (let i = 0; i < 60; i++) {
    await page.evaluate(() => window.__steps(20));
    if ((await page.locator('.bl-dialogue__choice, .rpg-battle').count()) > 0) return;
    if (await page.evaluate(() => !!window.__view()?.hud)) return;
    const talking = (await page.locator('.rpgk-talk').count()) > 0;
    if (!talking && !(await page.evaluate(() => window.blacklight.input.blocked))) return;
    if (talking)
      await page
        .locator('.bl-dialogue__box')
        .last()
        .tap({ timeout: 1000 })
        .catch(() => {});
  }
  throw new Error('The talk does not end.');
}
/** Taps a point of the scene. */
async function tapScene(page: Page, point: { x: number; y: number }): Promise<void> {
  const at = await page.evaluate((p) => {
    const { scene, viewport, app } = window.blacklight;
    const { x, y } = scene!.camera.toScreen(p);
    const box = app.canvas.getBoundingClientRect();
    return {
      x: box.left + viewport.originX + x * viewport.scale,
      y: box.top + viewport.originY + y * viewport.scale,
    };
  }, point);
  await page.touchscreen.tap(at.x, at.y);
}
/** Taps a cell of a town or of the cave, then waits until the hero stops. */
async function tapCell(page: Page, column: number, row: number): Promise<void> {
  await tapScene(page, { x: column * 32 + 16, y: row * 32 + 16 });
  for (let before = ''; ;) {
    await page.evaluate(() => window.__steps(16));
    const now = await place(page);
    if (now === before) return;
    before = now;
  }
}
/** Taps a cell of the isometric board. */
async function tapBoard(page: Page, { column, row }: Cell): Promise<void> {
  const at = await page.evaluate(([c, r]) => window.__view()!.map.cellToScene(c, r), [
    column,
    row,
  ] as const);
  await tapScene(page, at);
}
/** Goes to a map with a party, as the story would have. */
async function jump(page: Page, map: string, spawn: string | undefined, party: string[]) {
  await page.evaluate(
    ([to, at, members]) => {
      const { state, goto } = {
        state: window.blacklight.state,
        goto: window.blacklight.goto.bind(window.blacklight),
      };
      const known = state.get('rpg:party' as never) as unknown as { id: string }[];
      for (const id of members)
        if (!known.some((m) => m.id === id))
          state.set(
            'rpg:party' as never,
            [
              ...(state.get('rpg:party' as never) as unknown as object[]),
              {
                id,
                actor: id,
                level: 3,
                experience: 60,
                hp: 60,
                mp: 14,
                skills: [],
                statuses: [],
                equipment: {},
              },
            ] as never,
          );
      state.set('osk-joined' as never, true as never);
      void goto(to as never, (at ? { spawn: at } : undefined) as never);
    },
    [map, spawn, party] as const,
  );
  await page.waitForFunction((name) => window.blacklight.scene?.name === name, map);
  await page.evaluate(() => window.__steps(60));
}

for (const script of ['dev', 'preview'] as const)
  test.describe(script === 'dev' ? 'dev server' : 'release build', () => {
    const port = SERVERS[script];
    let stop: (() => void) | undefined;
    test.beforeAll(async () => {
      test.setTimeout(240_000);
      if (script === 'preview') run('pnpm', ['build'], template);
      stop = await serve(template, script, port);
    });
    test.afterAll(() => stop?.());

    test('the whole story with a gamepad, saved and loaded', async ({ page }) => {
      test.setTimeout(420_000);
      const errors = collectErrors(page);
      // Lines appear at once: a press always means the next one.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await open(page, port);
      await page.waitForTimeout(500);
      await shot(page, 'title');
      await checkLayout(page);
      await expect(page.getByRole('menuitem', { name: 'Continue' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      await press(page, PAD.a);
      await arrive(page, 'thistledown 4,5');
      await read(page, 'For nine days');
      await shot(page, 'intro');
      await read(page, 'The mill has stopped');
      await read(page, 'Nine days without a customer');
      await idle(page);

      // The quest, from Haskel.
      await walk(page, 'down', '4,7');
      await walk(page, 'right', '15,7');
      await press(page, PAD.up);
      await shot(page, 'thistledown');
      await press(page, PAD.a);
      await expect(page.locator('.bl-dialogue__name')).toHaveText('Haskel');
      await expect(page.locator('.bl-dialogue__portrait')).toHaveJSProperty('complete', true);
      expect(
        await page
          .locator('.bl-dialogue__portrait')
          .evaluate((image: HTMLImageElement) => image.naturalWidth),
      ).toBe(240);
      await read(page, 'Listen. Do you hear it?');
      await expect(text(page)).toContainText('is born in a cave');
      for (let i = 0; i < 4 && (await page.locator('.bl-dialogue__choice').count()) === 0; i++)
        await press(page, PAD.a);
      await expect(focused(page)).toHaveText('I will go.');
      await expect(text(page)).toContainText('Will you go and see?');
      await shot(page, 'talk');
      await checkLayout(page);
      await press(page, PAD.a);
      await read(page, 'New quest: Still air');
      await readAll(page);
      expect(await state(page, 'quest:still-air')).toMatchObject({ step: 'quarry' });

      // A chest, once.
      await walk(page, 'right', '19,7');
      await walk(page, 'down', '19,10');
      await walk(page, 'right', '22,10');
      await walk(page, 'up', '22,4');
      await press(page, PAD.a);
      await read(page, 'Got Tonic ×2.');
      await idle(page);
      expect(await state(page, 'rpg:bag')).toEqual({ tonic: 5 });

      // The stall: a coat, then wear it.
      await walk(page, 'down', '22,10');
      await walk(page, 'left', '19,10');
      await walk(page, 'down', '19,13');
      await walk(page, 'left', '14,13');
      await press(page, PAD.a);
      await read(page, 'Straw hats!');
      await expect(page.locator('.rpgk-panel h2')).toHaveText("Jory's stall");
      await press(page, PAD.down);
      await expect(focused(page)).toContainText('Quilted coat');
      await shot(page, 'shop');
      await checkLayout(page);
      await press(page, PAD.a);
      await press(page, PAD.a);
      await expect(page.locator('.rpgk-note')).toHaveText('Here you are.');
      await press(page, PAD.b);
      await idle(page);
      expect(await state(page, 'rpg:money')).toBe(5);
      await press(page, PAD.start);
      await shot(page, 'menu-items');
      await press(page, PAD.rb);
      await expect(focused(page)).toContainText('Weapon');
      await press(page, PAD.down);
      await expect(focused(page)).toContainText('Clothes');
      await press(page, PAD.a);
      await expect(focused(page)).toContainText('Quilted coat');
      await shot(page, 'menu-equipment');
      await checkLayout(page);
      await press(page, PAD.a);
      await press(page, PAD.rb);
      await shot(page, 'menu-party');
      await press(page, PAD.rb);
      await expect(page.locator('.rpgk-steps')).toContainText('find Osk in Cairnmouth');
      await shot(page, 'menu-journal');
      // A game with save points: no page to save on.
      await expect(page.getByRole('tab', { name: 'Save' })).toHaveCount(0);
      await press(page, PAD.b);
      await idle(page);

      // The second town: Osk joins, the lamp saves.
      await walk(page, 'right', '19,13');
      await walk(page, 'up', '19,10');
      await walk(page, 'right', '24,10');
      await cross(page, 'right', 'cairnmouth 2,12');
      await walk(page, 'right', '8,12');
      await walk(page, 'up', '8,10');
      await walk(page, 'right', '12,10');
      await walk(page, 'up', '12,6');
      await walk(page, 'right', '13,6');
      await shot(page, 'cairnmouth');
      await press(page, PAD.a);
      await read(page, 'Haskel sent you?');
      await read(page, 'She says you know the cave.');
      await read(page, 'Every stone.');
      await read(page, 'Osk joins the party.');
      await readAll(page);
      expect(await state(page, 'osk-joined')).toBe(true);
      expect(await state(page, 'quest:still-air')).toMatchObject({ step: 'hollow' });
      await walk(page, 'left', '12,6');
      await walk(page, 'up', '12,4');

      // The cave: lights, a ring, the pack.
      await cross(page, 'up', 'hollow 10,18');
      await walk(page, 'up', '10,13');
      await shot(page, 'hollow');
      await walk(page, 'right', '16,13');
      await walk(page, 'up', '16,9');
      await press(page, PAD.a);
      await read(page, 'Got River ring.');
      await idle(page);
      await walk(page, 'down', '16,13');
      await walk(page, 'left', '4,13');
      await walk(page, 'up', '4,11');
      await read(page, 'The dust in the passage stirs.');
      await fight(page);
      await readAll(page);
      expect(await state(page, 'pack-beaten')).toBe(true);

      // Nim joins, the lamp heals and saves.
      await walk(page, 'up', '4,8');
      await walk(page, 'right', '5,8');
      await press(page, PAD.a);
      await read(page, 'Is that light?');
      await readAll(page);
      expect(await state(page, 'nim-joined')).toBe(true);
      await walk(page, 'left', '4,8');
      await walk(page, 'up', '4,4');
      await walk(page, 'right', '7,4');
      await press(page, PAD.up);
      await press(page, PAD.a);
      await read(page, 'Everyone is rested.');
      await expect(page.locator('[data-slot]')).toHaveCount(6);
      await press(page, PAD.a);
      await expect(page.locator('[data-slot="1"]')).toContainText('Whistling Hollow');
      await shot(page, 'save');
      await checkLayout(page);
      await press(page, PAD.b);
      await idle(page);

      // The Throat: the battle on the isometric board.
      await walk(page, 'right', '10,4');
      await walk(page, 'up', '10,2');
      await stepOnce(page, 'up');
      await expect(page.locator('.bl-dialogue__choice')).toHaveCount(2, { timeout: 10_000 });

      await press(page, PAD.a);
      await read(page, 'Shhh. So loud.');
      await shot(page, 'throat-talk');
      await read(page, 'The valley cannot live without it!');
      await page.waitForFunction(() => window.__view()?.hud.mode === 'select');
      await shot(page, 'board');
      await fightOnBoard(page);
      await expect(text(page)).toBeVisible({ timeout: 15_000 });
      await readAll(page);
      await arrive(page, 'cairnmouth 12,4');
      expect(await state(page, 'wind-back')).toBe(true);
      expect(await state(page, 'quest:still-air')).toMatchObject({ step: 'return' });

      // Back to Haskel, the mill turning.
      await walk(page, 'down', '12,10');
      await walk(page, 'left', '8,10');
      await walk(page, 'down', '8,12');
      await walk(page, 'left', '1,12');
      await cross(page, 'left', 'thistledown 23,10');
      await walk(page, 'left', '19,10');
      await walk(page, 'up', '19,7');
      await walk(page, 'left', '15,7');
      await press(page, PAD.up);
      await shot(page, 'thistledown-windy');
      await press(page, PAD.a);
      await read(page, 'Ilka! The sails!');
      await read(page, 'It was not stolen');
      await read(page, 'Quest completed: Still air');
      await readAll(page);
      expect(await state(page, 'quest:still-air')).toMatchObject({ status: 'completed' });
      expect(await state(page, 'rpg:bag')).toMatchObject({ 'wind-charm': 1, 'river-ring': 1 });

      // Save in Cairnmouth, reload the page, and find everything again.
      await walk(page, 'right', '19,7');
      await walk(page, 'down', '19,10');
      await walk(page, 'right', '24,10');
      await cross(page, 'right', 'cairnmouth 2,12');
      await walk(page, 'right', '8,12');
      await walk(page, 'up', '8,10');
      await walk(page, 'right', '10,10');
      await walk(page, 'up', '10,9');
      await press(page, PAD.a);
      await read(page, 'Everyone is rested.');
      await press(page, PAD.right);
      await expect(focused(page)).toContainText('Slot 2');
      await press(page, PAD.a);
      await expect(page.locator('[data-slot="2"]')).toContainText('Cairnmouth');
      const before = await page.evaluate(() => window.blacklight.state.entries());

      await visit(page, port);
      await expect(page.locator('.bl-menu__item--focused')).toHaveText('Continue');
      await press(page, PAD.a);
      await expect(page.locator('[data-slot="2"]')).toBeVisible();
      await press(page, PAD.right);
      await expect(focused(page)).toContainText('Slot 2');
      await shot(page, 'load');
      await press(page, PAD.a);
      await expect(focused(page)).toHaveText('Load');
      await press(page, PAD.a);
      await arrive(page, 'cairnmouth 10,9');
      expect(await page.evaluate(() => window.blacklight.state.entries())).toEqual(before);
      expect(errors).toEqual([]);
    });

    for (const viewport of [
      { width: 360, height: 740 },
      { width: 740, height: 360 },
    ])
      test.describe(`a phone, ${viewport.width} × ${viewport.height}`, () => {
        test.use({ viewport, hasTouch: true, isMobile: true });

        test('plays with a finger', async ({ page }) => {
          const errors = collectErrors(page);
          await page.emulateMedia({ reducedMotion: 'reduce' });
          await open(page, port);
          await page.waitForTimeout(500);
          await shot(page, 'title');
          await checkLayout(page);
          // The other language, and back.
          await page.getByRole('menuitem', { name: 'Language' }).tap();
          await expect(page.locator('.title__name')).toHaveText('Là où dort le vent');
          await shot(page, 'title-fr');
          await checkLayout(page);
          await page.getByRole('menuitem', { name: 'Langue' }).tap();
          await page.getByRole('menuitem', { name: 'New game' }).tap();
          await arrive(page, 'thistledown 4,5');
          await tapThrough(page);

          // A tap walks there and talks.
          for (const cell of [
            [8, 7],
            [12, 7],
            [15, 6],
          ] as const)
            await tapCell(page, ...cell);
          await expect(page.locator('.bl-dialogue__name')).toHaveText('Haskel', {
            timeout: 10_000,
          });
          await shot(page, 'talk');
          await checkLayout(page);
          await tapThrough(page);
          await shot(page, 'choice');
          await checkLayout(page);
          // The answers stand on the box, however long the question is.
          const answers = (await page.locator('.bl-dialogue__choices').boundingBox())!;
          const box = (await page.locator('.bl-dialogue__box').boundingBox())!;
          expect(answers.y + answers.height).toBeLessThanOrEqual(box.y);
          await page.locator('.bl-dialogue__choice').first().tap();
          await tapThrough(page);
          expect(await state(page, 'quest:still-air')).toMatchObject({ step: 'quarry' });
          await shot(page, 'thistledown');

          await page.locator('.rpgk-hud__menu').tap();
          for (const name of ['Items', 'Equipment', 'Party', 'Journal']) {
            await page.getByRole('tab', { name }).tap();
            await expect(page.locator(`[data-page="${name.toLowerCase()}"]`)).toBeVisible();
            await page.waitForTimeout(150);
            await shot(page, `menu-${name.toLowerCase()}`);
            await checkLayout(page);
          }
          await page.getByRole('button', { name: 'Close' }).tap();
          await idle(page);

          // The second town, its lamp, and the first battle: put there by hand, played by touch.
          await jump(page, 'cairnmouth', 'cave', ['ilka', 'osk']);
          await shot(page, 'cairnmouth');
          await tapCell(page, 12, 9);
          await tapCell(page, 8, 10);
          await tapCell(page, 6, 9);
          await expect(page.locator('.bl-dialogue__name')).toHaveText('Sela', { timeout: 10_000 });
          await page.locator('.bl-dialogue__box').tap();
          await expect(page.locator('.rpgk-panel h2')).toBeVisible();
          await page.waitForTimeout(200);
          await shot(page, 'shop');
          await checkLayout(page);
          await page.getByRole('button', { name: 'Close' }).tap();
          await idle(page);
          await tapCell(page, 10, 8);
          await expect(text(page)).toContainText('Everyone is rested.', { timeout: 10_000 });
          await page.locator('.bl-dialogue__box').tap();
          await page.locator('[data-slot="1"]').tap();
          await expect(page.locator('[data-slot="1"]')).toContainText('Cairnmouth');
          await shot(page, 'save');
          await checkLayout(page);
          await page.getByRole('button', { name: 'Close' }).tap();
          await idle(page);
          await jump(page, 'hollow', 'entrance', ['ilka', 'osk']);
          await shot(page, 'hollow');
          await tapCell(page, 10, 14);
          await page.waitForTimeout(900);
          await tapCell(page, 6, 13);
          await page.waitForTimeout(900);
          await tapCell(page, 4, 11);
          await expect(text(page)).toContainText('The dust in the passage stirs.', {
            timeout: 10_000,
          });
          await tapThrough(page);
          await expect(page.locator('.rpg-menu button').first()).toBeVisible({ timeout: 15_000 });
          await shot(page, 'battle');
          await checkLayout(page);
          for (let i = 0; i < 200 && (await page.locator('.rpg-battle').count()) > 0; i++) {
            if ((await page.locator('.rpg-summary button').count()) > 0)
              await shot(page, 'battle-won');
            // Attack, the first opponent that can be picked, and the button of the summary.
            const next = page
              .locator(
                '.rpg-menu [data-key="attack"], .rpg-spot--enemies[data-bl-focus], .rpg-summary button',
              )
              .first();
            await next.tap({ timeout: 2000 }).catch(() => {});
          }
          await expect(page.locator('.rpg-battle')).toHaveCount(0);
          await tapThrough(page);
          await expect.poll(() => state(page, 'pack-beaten')).toBe(true);

          // The board: a unit, a cell, a command, and the end of the turn.
          await page.evaluate(() => {
            const { state } = window.blacklight;
            state.set('nim-joined' as never, true as never);
          });
          await jump(page, 'throat', undefined, ['ilka', 'osk', 'nim']);
          await tapThrough(page);
          await page.waitForFunction(() => window.__view()?.hud.mode === 'select');
          await shot(page, 'board');
          const start = await page.evaluate(() => window.__view()!.battle.unit('nim').cell!);
          await tapBoard(page, start);
          await expect.poll(async () => (await hud(page))!.mode).toBe('move');
          await shot(page, 'board-move');
          const goal = { column: start.column + 1, row: start.row };
          await tapBoard(page, goal);
          await expect(page.locator('.rpg-menu [data-key="guard"]')).toBeVisible();
          await shot(page, 'board-menu');
          await checkLayout(page);
          await page.locator('.rpg-menu [data-key="guard"]').tap();
          await page.waitForFunction(() => window.__view()?.hud.mode === 'select');
          expect(await page.evaluate(() => window.__view()!.battle.unit('nim').cell)).toEqual(goal);
          expect(errors).toEqual([]);
        });
      });
  });

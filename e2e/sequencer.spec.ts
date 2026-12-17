// SEQ-03 and SEQ-05 in a real browser: a sequence of a real game waits for its dialogue and ends
// the same when skipped, a saved file reaches the playing one, and the editor's preview scrubs the
// scene without ever leaving it.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type {} from '@blacklight/core';
import { linkNodeModules } from './link';
import { serve } from './server';

const fixture = resolve(import.meta.dirname, 'fixtures/tooling');
const port = 5397;
const FILE = 'scenes/arena/intro.sequence.json';
let root: string;
let stop: (() => void) | undefined;

test.beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'blacklight-sequencer-'));
  cpSync(fixture, root, {
    recursive: true,
    filter: (path) => !/node_modules|\.blacklight|dist/.test(path.slice(fixture.length)),
  });
  linkNodeModules(join(fixture, 'node_modules'), join(root, 'node_modules'));
  // A second scene to go to, and a cutscene the scene plays on a key.
  write('scenes/cave/cave.scene.ts', SCENE_CAVE);
  const scene = join(root, 'scenes/arena/arena.scene.ts');
  writeFileSync(
    scene,
    readFileSync(scene, 'utf8')
      .replace(
        "import { Scene } from '@blacklight/core';",
        "import { Scene } from '@blacklight/core';\nimport { playSequence } from '@blacklight/sequencer';",
      )
      .replace(
        '  /** Points per step',
        `  ending = '';
  async cutscene() {
    const player = playSequence(this, 'intro', {
      markers: { openGate: ({ skipping }) => (this.gate = skipping ? 'skipped' : 'opened') },
    });
    this.ending = await player.finished;
  }
  gate = '';

  /** Points per step`,
      ),
  );
  stop = await serve(root, 'dev', port);
});
test.afterAll(() => {
  stop?.();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const SCENE_CAVE = `import { Scene } from '@blacklight/core';
export default class Cave extends Scene {}
`;

function write(path: string, text: string): void {
  const file = join(root, path);
  cpSync(join(root, 'scenes/arena/arena.layout.json'), file);
  writeFileSync(file, text);
}

interface Arena {
  cutscene(): Promise<void>;
  ending: string;
  gate: string;
  hero: { x: number; animation: string };
  camera: { zoom: number };
}
const arena = () => {
  const { ending, gate, hero, camera } = window.blacklight.scene as unknown as Arena;
  return { ending, gate, x: hero.x, animation: hero.animation, zoom: camera.zoom };
};

async function start(page: Page, query = ''): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`http://localhost:${port}/${query}`);
  await expect(page.locator('#game')).toHaveAttribute('data-blacklight-state', 'running', {
    timeout: 30_000,
  });
  // Set once the debug channel answers.
  await page.waitForFunction(() => window.blacklight);
  return errors;
}

const step = (page: Page, n: number) => page.evaluate((n) => window.blacklight.step(n), n);

test('plays in the game, waits for its dialogue, and skipping ends the same way', async ({
  page,
}) => {
  const errors = await start(page);
  const run = () =>
    page.evaluate(() => {
      window.blacklight.pause();
      void (window.blacklight.scene as unknown as Arena).cutscene();
    });
  await run();
  await step(page, 61);
  expect(await page.evaluate(arena)).toMatchObject({ animation: 'run', ending: '' });
  await expect(page.locator('.bl-dialogue')).toContainText('Mira');
  // The line holds the clock: far more steps than the sequence has.
  await step(page, 300);
  expect(await page.evaluate(arena)).toMatchObject({ gate: '', ending: '' });
  // The first press completes the text, the next one reads the line.
  for (let i = 0; i < 2; i++) {
    await page.keyboard.down('Enter');
    await step(page, 2);
    await page.keyboard.up('Enter');
    await step(page, 2);
  }
  await step(page, 60);
  const watched = await page.evaluate(arena);
  expect(watched).toMatchObject({ gate: 'opened', ending: 'ended', x: 220, zoom: 2 });
  await expect(page.locator('.bl-dialogue')).toHaveCount(0);

  errors.push(...(await start(page)));
  await run();
  await step(page, 20);
  await page.evaluate(() => {
    const scene = window.blacklight.scene!;
    (scene.find('SequencePlayer') as unknown as { skip(): void }).skip();
  });
  await step(page, 2);
  const { ending, gate, ...skipped } = await page.evaluate(arena);
  expect([ending, gate]).toEqual(['skipped', 'skipped']);
  expect(skipped).toEqual({ x: watched.x, animation: watched.animation, zoom: watched.zoom });
  expect(errors).toEqual([]);
});

/** A tool on the dev server's WebSocket, like the VS Code extension. */
async function connect() {
  const info = JSON.parse(readFileSync(join(root, '.blacklight/dev-server.json'), 'utf8')) as {
    token: string;
  };
  const socket = new WebSocket(`ws://localhost:${port}/?token=${info.token}`, 'vite-hmr');
  type Answer = { kind: string; id?: string; result?: unknown; error?: string };
  const waiting = new Map<string, (answer: Answer) => void>();
  socket.addEventListener('message', (event) => {
    const { event: name, data } = JSON.parse(String(event.data)) as {
      event?: string;
      data?: Answer;
    };
    if (name === 'blacklight:debug' && data?.kind === 'response') waiting.get(data.id!)?.(data);
  });
  await new Promise((ready) => socket.addEventListener('open', ready));
  let next = 0;
  return {
    call: async <T>(method: string, params: Record<string, unknown> = {}, target = 'tool') => {
      const id = `s${next++}`;
      const answer = await new Promise<Answer>((resolve, reject) => {
        waiting.set(id, resolve);
        setTimeout(() => reject(new Error(`No answer to ${method}.`)), 2000);
        socket.send(
          JSON.stringify({
            type: 'custom',
            event: 'blacklight:debug',
            data: { kind: 'request', id, method, params, target },
          }),
        );
      });
      if (answer.error) throw new Error(answer.error);
      return answer.result as T;
    },
    close: () => socket.close(),
  };
}

test('the editor scrubs and plays the scene, which never leaves', async ({ page }) => {
  const errors = await start(page, '?blacklight-client=tool&blacklight-preview-scene=arena');
  const tool = await connect();
  const file = JSON.parse(readFileSync(join(root, FILE), 'utf8')) as {
    tracks: { properties?: { x?: { at: number; value: number }[] } }[];
  };
  // The page opens its channel once its scene is there.
  await expect.poll(() => tool.call('hello').catch(() => null), { timeout: 30_000 }).toBeTruthy();
  const info = await tool.call<Record<string, unknown>>('sequence.open', {
    scene: 'arena',
    file,
    path: FILE,
  });
  expect(info).toMatchObject({ scene: 'arena', duration: 2.5, time: 0, playing: false });
  expect(
    (info.objects as { name: string; animations: string[] }[]).find((o) => o.name === 'Hero'),
  ).toMatchObject({ animations: ['idle', 'run'] });

  const at = await tool.call<{ values: Record<string, Record<string, number>> }>('sequence.seek', {
    time: 1,
  });
  expect(at.values.Hero!.x).toBeCloseTo(140, 5);
  await expect(page.locator('.bl-dialogue')).toContainText('Mira');
  // The same time gives the same state, from either side.
  await tool.call('sequence.seek', { time: 0.2 });
  await expect(page.locator('.bl-dialogue')).toHaveCount(0);
  const again = await tool.call<typeof at>('sequence.seek', { time: 1 });
  expect(again).toEqual(at);

  // A change shows at once, where the playhead is.
  file.tracks[1]!.properties!.x![1]!.value = 160;
  const changed = await tool.call<typeof at>('sequence.update', { file });
  expect(changed.values.Hero!.x).toBeCloseTo(110, 5);
  expect(await tool.call('sequence.place', { target: 'Hero', x: 160, y: 90 })).toMatchObject({
    x: expect.any(Number) as number,
    y: expect.any(Number) as number,
  });

  await page.evaluate(() => window.blacklight.goto('cave'));
  expect(await page.evaluate(() => window.blacklight.scene!.name)).toBe('arena');

  await tool.call('sequence.play', { from: 2.2 });
  await expect
    .poll(async () => (await tool.call<{ playing: boolean }>('sequence.state')).playing)
    .toBe(false);
  await tool.call('sequence.close');
  // The fixture's hero stands at 60: nothing of the preview stays.
  expect(await page.evaluate(arena)).toMatchObject({ x: 60, zoom: 1 });
  tool.close();
  expect(errors).toEqual([]);
});

test('a saved sequence reaches the one that plays, without a reload', async ({ page }) => {
  const errors = await start(page);
  await page.evaluate(() => {
    window.blacklight.pause();
    window.marker = 1;
    void (window.blacklight.scene as unknown as Arena).cutscene();
  });
  await step(page, 31);
  const before = (await page.evaluate(arena)).x;
  writeFileSync(
    join(root, FILE),
    readFileSync(join(root, FILE), 'utf8').replace('"value": 220', '"value": 300'),
  );
  await expect
    .poll(async () => {
      await step(page, 1);
      return (await page.evaluate(arena)).x;
    })
    .toBeGreaterThan(before + 12);
  expect(await page.evaluate(() => window.marker)).toBe(1);
  const types = readFileSync(join(root, '.blacklight/types.d.ts'), 'utf8');
  expect(types).toContain('"intro": { objects: "Hero"; markers: "openGate" };');
  expect(errors).toEqual([]);
});

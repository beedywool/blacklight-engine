// SEQ-04 and SEQ-05 in a real browser: the page of the VS Code sequence editor with its own
// controller (only the `vscode` module is a stand-in), on a real dev server. What people do with a
// mouse and a keyboard changes the file, one undo step at a time, and the scene follows.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { SequenceController } from '../packages/vscode/src/editors/sequence';
import type { LiveGame } from '../packages/vscode/src/live';
import { linkNodeModules } from './link';
import { serve } from './server';
import type * as Stub from './vscode-stub';

const repo = resolve(import.meta.dirname, '..');
const fixture = join(import.meta.dirname, 'fixtures/tooling');
const port = 5393;
const FILE = 'scenes/arena/intro.sequence.json';
let root: string;
let stop: (() => void) | undefined;
let built: {
  stub: typeof Stub;
  SequenceController: typeof SequenceController;
  LiveGame: typeof LiveGame;
};
let script: string;
let original: string;

/** The esbuild of tsup, which builds the extension itself. */
function esbuild() {
  const tsup = createRequire(join(repo, 'packages/vscode/package.json')).resolve('tsup');
  return createRequire(tsup)('esbuild') as {
    build(options: object): Promise<{ outputFiles: { text: string }[] }>;
  };
}

test.beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'blacklight-sequence-editor-'));
  cpSync(fixture, root, {
    recursive: true,
    filter: (path) => !/node_modules|\.blacklight|dist/.test(path.slice(fixture.length)),
  });
  linkNodeModules(join(fixture, 'node_modules'), join(root, 'node_modules'));
  original = readFileSync(join(root, FILE), 'utf8');
  const host = await esbuild().build({
    stdin: {
      contents: `export * as stub from './e2e/vscode-stub';
export { SequenceController } from './packages/vscode/src/editors/sequence';
export { LiveGame } from './packages/vscode/src/live';`,
      resolveDir: repo,
      loader: 'ts',
    },
    bundle: true,
    format: 'cjs',
    platform: 'node',
    write: false,
    logLevel: 'error',
    alias: { vscode: join(repo, 'e2e/vscode-stub.ts') },
  });
  const out = join(root, '.sequence-host.cjs');
  writeFileSync(out, host.outputFiles[0]!.text);
  built = createRequire(import.meta.url)(out) as typeof built;
  const page = await esbuild().build({
    entryPoints: [join(repo, 'packages/vscode/webview/sequence.ts')],
    bundle: true,
    format: 'iife',
    write: false,
    logLevel: 'error',
  });
  script = page.outputFiles[0]!.text;
  stop = await serve(root, 'dev', port);
});
test.afterAll(() => {
  stop?.();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

interface File {
  tracks: {
    type: string;
    target?: string;
    off?: boolean;
    keys?: { at: number; value?: number; ease?: unknown }[];
    clips?: Record<string, unknown>[];
    markers?: Record<string, unknown>[];
    properties?: Record<string, { at: number; value?: number; ease?: unknown }[]>;
  }[];
}

/** The page of the editor with its styles and fonts, as `pageHtml` of the extension makes it. */
async function serveEditor(media: string): Promise<{ server: Server; url: string }> {
  const html = `<!doctype html><html lang="en"><head><link rel="stylesheet" href="/webview.css"></head><body data-page="sequence"><div id="app"></div><script src="/page.js"></script></body></html>`;
  const server = createServer((request, response) => {
    const path = request.url ?? '/';
    response.setHeader(
      'content-type',
      path === '/'
        ? 'text/html'
        : path.endsWith('.css')
          ? 'text/css'
          : path.endsWith('.js')
            ? 'text/javascript'
            : 'font/woff2',
    );
    if (path === '/') response.end(html);
    else if (path === '/page.js') response.end(script);
    else if (/^\/(webview\.css|fonts\/[\w-]+\.woff2)$/.test(path))
      response.end(readFileSync(join(media, path)));
    else response.writeHead(404).end();
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  return { server, url: `http://127.0.0.1:${(server.address() as { port: number }).port}/` };
}

/** The editor on a file, in a page of some size. */
async function open(page: Page, size = { width: 1200, height: 900 }, text = original) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize(size);
  const { stub } = built;
  const document = stub.openDocument(join(root, FILE), text);
  const live = new built.LiveGame();
  const controller = new built.SequenceController(document as never, live);
  let receive: (message: never) => void = () => {};
  const media = join(repo, 'packages/vscode/media');
  // Another origin than the frame, as in VS Code, but a local one: Chromium asks before a page of
  // the internet may load a local address.
  const { server, url } = await serveEditor(media);
  await page.exposeFunction('toHost', (message: never) => receive(message));
  await page.addInitScript(() => {
    (window as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({
      postMessage: (message: unknown) =>
        void (window as unknown as { toHost(m: unknown): void }).toHost(message),
      getState: () => undefined,
      setState: () => {},
    });
  });
  controller.attach(
    {
      onDidReceiveMessage: (listener: typeof receive) => {
        receive = listener;
        return { dispose: () => {} };
      },
      postMessage: (message: unknown) =>
        page.evaluate((m) => window.postMessage(m, '*'), message).catch(() => undefined),
    } as never,
    (() => ({ dispose: () => {} })) as never,
  );
  await page.goto(url);
  await controller.start();
  await expect(page.locator('.preview-overlay')).toHaveClass(/gone/, { timeout: 30_000 });
  return {
    document,
    controller,
    errors,
    file: () => JSON.parse(document.getText()) as File,
    item: (name: RegExp) => page.locator('.seq-item').and(page.getByRole('button', { name })),
    x: () => controller.state().info!.values.Hero!.x as number,
    close: () => {
      controller.dispose();
      server.close();
    },
  };
}

async function drag(page: Page, from: { x: number; y: number }, by: { x: number; y?: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x / 2, from.y + (by.y ?? 0) / 2, { steps: 4 });
  await page.mouse.move(from.x + by.x, from.y + (by.y ?? 0), { steps: 4 });
  await page.mouse.up();
}
async function center(locator: ReturnType<Page['locator']>) {
  // The timeline may be drawing its rows again.
  await expect.poll(() => locator.boundingBox()).not.toBeNull();
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
}

test('drags, trims, snaps, undoes, and the scene follows the playhead', async ({ page }) => {
  const editor = await open(page);
  const { file, item } = editor;
  const key = item(/^Hero, x: 220/);
  const lane = page.locator('.seq-lane[data-lane="key:x"]');
  const perSecond = async () => {
    const a = await center(item(/^Hero, x: 60/));
    return ((await center(key)).x - a.x) / 2;
  };
  const scale = await perSecond();

  // Scrubbing the ruler moves the hero of the game.
  const start = (await center(item(/^Hero, x: 60/))).x;
  const ruler = (await page.locator('.seq-ruler').boundingBox())!;
  await page.mouse.click(start + scale, ruler.y + 10);
  await expect.poll(editor.x).toBeCloseTo(140, 0);

  // A key dragged near another snaps to its time; Alt puts it anywhere.
  await drag(page, await center(key), { x: scale * 0.5 + 4 });
  await expect.poll(() => file().tracks[1]!.properties!.x![1]!.at).toBe(2.5);
  expect(editor.document.past).toHaveLength(1);
  // The scene shows the change without a save: 80 of the 200 pixels at 1 s of 2.5 s.
  await expect.poll(editor.x).toBeCloseTo(124, 0);
  await page.keyboard.press('Control+KeyD');
  await expect.poll(() => file().tracks[1]!.properties!.x!.length).toBe(3);
  await page.getByRole('button', { name: /^Undo/ }).click();
  await page.getByRole('button', { name: /^Undo/ }).click();
  await expect.poll(() => file().tracks[1]!.properties!.x!.map((k) => k.at)).toEqual([0, 2]);
  await expect.poll(editor.x).toBeCloseTo(140, 0);
  await page.getByRole('button', { name: /^Redo/ }).click();
  await expect.poll(() => file().tracks[1]!.properties!.x![1]!.at).toBe(2.5);
  await page.getByRole('button', { name: /^Undo/ }).click();

  // The edge of a clip trims it.
  const clip = item(/^Hero animation/);
  const { box } = await center(clip);
  await drag(page, { x: box.x + box.width - 3, y: box.y + 10 }, { x: -scale });
  await expect.poll(() => file().tracks[2]!.clips![0]).toMatchObject({ at: 0, duration: 1 });
  // Escape gives a drag up.
  const steps = editor.document.past.length;
  await page.mouse.move(box.x + 30, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 130, box.y + 10, { steps: 5 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(file().tracks[2]!.clips![0]).toMatchObject({ at: 0, duration: 1 });
  expect(editor.document.past).toHaveLength(steps);

  // A double click adds a key with the value of that moment.
  await lane.dblclick({ position: { x: scale + 14, y: 15 } });
  await expect.poll(() => file().tracks[1]!.properties!.x![1]).toMatchObject({ at: 1, value: 140 });

  // The hero itself can be dragged over the picture: keys where the playhead is.
  const handle = page.getByRole('button', { name: /^Move Hero/ });
  await drag(page, await center(handle), { x: 40, y: 0 });
  await expect.poll(() => file().tracks[1]!.properties!.x![1]!.value).toBeGreaterThan(150);
  expect(file().tracks[1]!.properties!.y).toHaveLength(1);
  expect(editor.errors).toEqual([]);
  editor.close();
});

test('selects, copies, adds tracks, shapes a curve and plays from the keyboard', async ({
  page,
}) => {
  const editor = await open(page);
  const { file, item } = editor;

  // A rectangle over the zoom keys and the hero's.
  const first = (await page.locator('.seq-lane[data-lane="key:zoom"]').boundingBox())!;
  const last = (await page.locator('.seq-lane[data-lane="key:x"]').boundingBox())!;
  await drag(
    page,
    { x: first.x + first.width - 20, y: first.y + 3 },
    { x: -first.width + 60, y: last.y + last.height - 4 - first.y },
  );
  await expect(page.locator('.seq-item.selected')).toHaveCount(2);
  await expect(page.locator('.seq-side h2')).toHaveText('2 selected');
  await item(/^Camera, zoom: 1/).click({ modifiers: ['Shift'] });
  await expect(page.locator('.seq-item.selected')).toHaveCount(3);

  // Copied keys come back at the playhead, on their own tracks.
  await page.keyboard.press('Control+KeyC');
  await page.keyboard.press('End');
  await page.keyboard.press('Control+KeyV');
  await expect
    .poll(() => file().tracks[0]!.properties!.zoom!.map((k) => k.at))
    .toEqual([0, 2, 2.5, 4.5]);
  await page.keyboard.press('Delete');
  await expect.poll(() => file().tracks[0]!.properties!.zoom!.length).toBe(2);

  // Arrows walk from key to key; Alt moves.
  await item(/^Camera, zoom: 1/).click();
  await page.keyboard.press('ArrowRight');
  await expect(item(/^Camera, zoom: 2/)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(item(/^Hero, x: 220/)).toBeFocused();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect.poll(() => file().tracks[1]!.properties!.x![1]!.at).toBe(1.95);

  // The curve: a name, then a handle of it.
  await item(/^Camera, zoom: 1/).click();
  const grip = page.getByRole('button', { name: /^Start of the curve/ });
  await drag(page, await center(grip), { x: 10, y: -30 });
  await expect.poll(() => Array.isArray(file().tracks[0]!.properties!.zoom![0]!.ease)).toBe(true);
  await expect(page.locator('[data-key="ease"]')).toContainText('custom');

  // A track from the menu comes with the values of the scene.
  await page.locator('[data-key="add-track"]').click();
  await page.getByRole('option', { name: /^Object/ }).click();
  await expect.poll(() => file().tracks.at(-1)).toMatchObject({ type: 'object' });
  expect(file().tracks.at(-1)!.target).not.toBe('Hero');

  // Space plays from the playhead to the end, where it stays.
  await page.keyboard.press('Escape');
  await page.locator('.seq-ruler').focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Space');
  await expect(page.locator('[data-key="play"]')).toHaveAttribute('aria-label', /Pause/);
  await expect.poll(() => editor.controller.state().info!.time).toBeGreaterThan(0.3);
  await page.keyboard.press('Space');
  await expect(page.locator('[data-key="play"]')).toHaveAttribute('aria-label', /Play/);
  expect(editor.controller.state().info!.scene).toBe('arena');
  expect(editor.errors).toEqual([]);
  editor.close();
});

test('works in a narrow panel', async ({ page }) => {
  const editor = await open(page, { width: 360, height: 800 });
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(wide).toBeLessThanOrEqual(360);
  await editor.item(/^Dialogue/).click();
  await expect(page.locator('[data-key="text"]')).toHaveValue('Who lit the lamp?');
  await page.locator('[data-key="text"]').fill('arena.lamp');
  await page.locator('[data-key="speaker"]').click();
  await expect.poll(() => editor.file().tracks[3]!.clips![0]!.text).toBe('arena.lamp');
  editor.close();
});

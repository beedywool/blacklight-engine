// What the two specs of the docs share: the examples found in the pages and in the files, a served
// build, and the check of one live example.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { cpus } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { gameMs } from './fast-clock';
import { run, serve } from './server';

export const repo = resolve(import.meta.dirname, '..');
export const docs = join(repo, 'docs');
export const examples = join(docs, 'examples');
/**
 * `DOCS_BASE=/blacklight-engine/` checks a build made for a sub-path (GitHub Pages): `vitepress
 * preview` reads the same variable through the config and serves the site under that path.
 */
export const base = (process.env.DOCS_BASE ?? '').replace(/^\/*/, '/').replace(/\/+$/, '');
/** The docs under `port`, for {@link openDocs}. */
export const siteAt = (port: number) => `http://localhost:${port}${base}`;
/**
 * First appearance of the code editor: CodeMirror is a chunk loaded when an editor mounts, and
 * `vitepress preview` brotli-compresses every response on the fly at the highest quality. On the
 * Windows runner, with the previews' software WebGL keeping the CPUs busy, that one response took
 * 5–8 s (and more than 13 s once), past the 5 s default of an expect.
 */
export const EDITOR = 30_000;

/** Markdown files under `dir`, without the generated API reference. */
export function pages(dir = docs): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (['node_modules', 'api', 'public', 'examples', '.vitepress'].includes(name)) return [];
    if (statSync(path).isDirectory()) return pages(path);
    return name.endsWith('.md') ? [path] : [];
  });
}

/** URL of a docs page from its file. */
export function pageUrl(file: string): string {
  return `/${relative(docs, file)
    .replace(/\\/g, '/')
    .replace(/(index)?\.md$/, '')}`;
}

/** `src` of every `<LiveExample>` and `<BlExercise>` (both draw one live example) by page URL. */
export function examplesByPage(): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const file of pages()) {
    const sources = [
      ...readFileSync(file, 'utf8').matchAll(/<(?:LiveExample|BlExercise)\s[^>]*src="([^"]+)"/g),
    ];
    if (!sources.length) continue;
    result.set(
      pageUrl(file),
      sources.map((match) => match[1]!),
    );
  }
  return result;
}

/** `src` of every `<BlExercise>` by page URL. */
export function exercisesByPage(): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const file of pages()) {
    const sources = [...readFileSync(file, 'utf8').matchAll(/<BlExercise\s[^>]*src="([^"]+)"/g)];
    if (sources.length)
      result.set(
        pageUrl(file),
        sources.map((match) => match[1]!),
      );
  }
  return result;
}

/**
 * Tutorial exercises from the files: `tutorials/<topic>/<n>-<name>.ts` or a folder of that name
 * holding a `main.ts`, each with a `.solution` twin. Other files there (checks) are helpers.
 */
export function tutorialFiles(): { starts: string[]; solutions: string[] } {
  const starts: string[] = [];
  const solutions: string[] = [];
  const root = join(examples, 'tutorials');
  for (const topic of readdirSync(root)) {
    const dir = join(root, topic);
    if (!statSync(dir).isDirectory()) continue;
    for (const name of readdirSync(dir)) {
      const id = /^(\d+-[\w-]+?)(\.solution)?(\.ts)?$/.exec(name);
      if (!id || (!id[3] && !existsSync(join(dir, name, 'main.ts')))) continue;
      (id[2] ? solutions : starts).push(`tutorials/${topic}/${id[1]}${id[2] ?? ''}`);
    }
  }
  return { starts: starts.sort(), solutions: solutions.sort() };
}

/** Example ids from the files: `group/name.ts` and folders `group/name/` holding a `main.ts`. */
export function exampleFiles(): string[] {
  const ids: string[] = [];
  for (const group of readdirSync(examples)) {
    const dir = join(examples, group);
    if (
      ['assets', 'playground', 'getting-started', 'tutorials'].includes(group) ||
      !statSync(dir).isDirectory()
    )
      continue;
    for (const name of readdirSync(dir)) {
      if (name.endsWith('.ts')) ids.push(`${group}/${name.slice(0, -3)}`);
      else if (existsSync(join(dir, name, 'main.ts'))) ids.push(`${group}/${name}`);
    }
  }
  return [...ids, ...tutorialFiles().starts].sort();
}

/**
 * Scrolls to a live example, waits for its preview and returns what is wrong with it: an error
 * reported by the runner, console errors from the page and its frames, or a blank canvas.
 */
export async function checkExample(live: Locator, consoleErrors: string[]): Promise<string[]> {
  await live.scrollIntoViewIfNeeded();
  await expect(live).toHaveAttribute('data-status', /running|error/, { timeout: 45_000 });
  // Errors thrown a few frames after the start still count.
  await live.page().waitForTimeout(500);
  const problems: string[] = [];
  const error = await live.getAttribute('data-error');
  if (error) problems.push(`error: ${error}`);
  if ((await live.getAttribute('data-status')) !== 'running') problems.push('did not run');
  else if (!(Number(await live.getAttribute('data-lit')) > 0)) problems.push('blank canvas');
  problems.push(...consoleErrors.splice(0).map((message) => `console: ${message}`));
  return problems;
}

export function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

/**
 * Opens the code of a live example in its full-screen dialog. The dialog mirrors the example's
 * `data-*` state, so it can stand in for the example in the checks below. Returns once its editor
 * is there.
 */
export async function openCode(page: Page, live: Locator): Promise<Locator> {
  const dialog = page.locator('.bl-dialog');
  if (!(await dialog.isVisible())) await live.locator('.bl-live__open').click();
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.cm-content')).toBeVisible({ timeout: EDITOR });
  return dialog;
}

/** Closes the code dialog, if it is open. */
export async function closeCode(page: Page): Promise<void> {
  const dialog = page.locator('.bl-dialog');
  if (!(await dialog.isVisible())) return;
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
}

/** Replaces the text of the editor inside `host` and waits for the run it triggers to start. */
export async function setEditorText(page: Page, host: Locator, text: string): Promise<void> {
  const run = (await host.getAttribute('data-run')) ?? '0';
  await host.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText(text);
  await expect(host).not.toHaveAttribute('data-run', run, { timeout: 10_000 });
}

/** Files of an example id, relative to it: `main.ts` for a single file. */
export function exampleSources(id: string): Map<string, string> {
  const files = new Map<string, string>();
  if (existsSync(join(examples, `${id}.ts`))) {
    files.set('main.ts', readFileSync(join(examples, `${id}.ts`), 'utf8'));
    return files;
  }
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|json)$/.test(name))
        files.set(
          relative(join(examples, id), path).replace(/\\/g, '/'),
          readFileSync(path, 'utf8'),
        );
    }
  };
  walk(join(examples, id));
  return files;
}

/** Clicks the middle of a preview inside `host`, then holds each key for a moment. */
export async function pressKeys(page: Page, host: Locator, keys: string[]): Promise<void> {
  // Held for a few steps: a click shorter than a step is not seen by `pointer.pressed`.
  const box = (await host.locator('.bl-preview iframe').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(Math.max(40, gameMs(100)));
  await page.mouse.up();
  for (const key of keys) {
    await page.keyboard.down(key);
    await page.waitForTimeout(gameMs(400));
    await page.keyboard.up(key);
  }
}

/** Builds the docs, unless `pnpm check` has, and serves them on `port`. */
export async function openDocs(port: number): Promise<() => void> {
  if (!process.env.BLACKLIGHT_DOCS_BUILT) run('pnpm', ['run', 'build'], docs);
  return serve(docs, 'preview', port);
}

/**
 * Examples to look at: those named by `BLACKLIGHT_EXAMPLES` (ids separated by spaces, set by
 * `pnpm check` when a change is about these only), else all of them.
 */
const chosen = process.env.BLACKLIGHT_EXAMPLES?.split(' ').filter(Boolean);

/** A list of examples by page without those not asked for. */
export function onlyChosen(list: Map<string, string[]>): Map<string, string[]> {
  if (!chosen) return list;
  return new Map([...list].filter(([, ids]) => ids.some(isChosen)));
}

/** Whether an example has to be looked at. */
export const isChosen = (id: string) => !chosen || chosen.includes(id);

/** Pages open at the same time: each draws its games in software, so a small machine gets two. */
const AT_ONCE = Math.max(2, Math.min(4, Math.floor(cpus().length / 3)));

/** Calls `visit` for each item, several at a time, each with a page of its own. */
export async function eachInPages<T>(
  context: BrowserContext,
  items: T[],
  visit: (item: T, page: Page, consoleErrors: string[]) => Promise<void>,
): Promise<void> {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
      const page = await context.newPage();
      const errors = watchConsole(page);
      for (let item = queue.shift(); item !== undefined; item = queue.shift())
        await visit(item, page, errors);
      await page.close();
    }),
  );
}

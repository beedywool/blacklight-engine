// DOC-02, DOC-04: every live example of the docs runs in the real engine without errors and draws
// on its canvas, and every exercise has a solution that passes its check.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { test } from './fast-clock';
import {
  checkExample,
  closeCode,
  docs,
  eachInPages,
  exampleFiles,
  examplesByPage,
  exampleSources,
  exercisesByPage,
  isChosen,
  onlyChosen,
  openCode,
  openDocs,
  pressKeys,
  repo,
  siteAt,
  tutorialFiles,
} from './docs-shared';
import { RENDERING_RETRIES } from './tiers';

test.describe.configure({ retries: RENDERING_RETRIES });

const port = 5382;
const site = siteAt(port);
let stop: (() => void) | undefined;

test.beforeAll(async () => {
  test.setTimeout(600_000);
  stop = await openDocs(port);
});

test.afterAll(() => stop?.());

test('every live example runs, draws and logs no error', async ({ context }) => {
  test.setTimeout(900_000);
  const failures: string[] = [];
  let checked = 0;
  const todo = onlyChosen(examplesByPage());
  await eachInPages(context, [...todo], async ([url, sources], page, consoleErrors) => {
    await page.goto(`${site}${url}`);
    const lives = page.locator('.bl-live');
    await expect(lives).toHaveCount(sources.length, { timeout: 30_000 });
    for (let i = 0; i < sources.length; i++) {
      if (!isChosen(sources[i]!)) continue;
      const problems = await checkExample(lives.nth(i), consoleErrors);
      for (const problem of problems) failures.push(`${url} ${sources[i]}: ${problem}`);
      checked++;
    }
  });
  expect(failures).toEqual([]);
  if (todo.size === examplesByPage().size) expect(checked).toBeGreaterThan(50);
});

test('every example file is shown on a docs page', () => {
  const shown = new Set([...examplesByPage().values()].flat());
  const files = exampleFiles();
  expect(files.filter((id) => !shown.has(id))).toEqual([]);
  expect([...shown].filter((id) => !files.includes(id))).toEqual([]);
});

test('every behavior, widget and transition has a live example', () => {
  const files = new Set(exampleFiles());
  const behaviors = readFileSync(join(repo, 'packages/core/src/behaviors/index.ts'), 'utf8')
    .match(/export const behaviors = \{([\s\S]*?)\n\};/)![1]!
    .matchAll(/^ {2}(\w+):/gm);
  const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  const required = [
    ...[...behaviors].map((match) => `behaviors/${kebab(match[1]!)}`),
    ...readdirSync(join(repo, 'packages/ui/src/widgets'))
      .filter((name) => name.endsWith('.vue') && name !== 'ToastHost.vue')
      .map((name) => `widgets/${kebab(name.slice(0, -4)).slice(1)}`),
    'widgets/toasts',
    ...[
      ...readFileSync(join(repo, 'packages/ui/src/transitions.ts'), 'utf8').matchAll(
        /defineTransition\('([\w-]+)'/g,
      ),
    ]
      .map((match) => `transitions/${match[1]}`)
      .filter((id) => !id.endsWith('blinds') && !id.endsWith('pop')),
    'transitions/slide-left',
    'transitions/slide-right',
    'transitions/slide-up',
    'transitions/slide-down',
    'transitions/distort',
    'transitions/none',
  ];
  expect(new Set(required).size).toBeGreaterThanOrEqual(19 + 16 + 12);
  expect([...new Set(required)].filter((id) => !files.has(id))).toEqual([]);
});

test('every exercise has a solution its button applies, and no page shows it', () => {
  const { starts, solutions } = tutorialFiles();
  const exercises = [...exercisesByPage()].flatMap(([url, ids]) => ids.map((id) => ({ url, id })));
  expect(exercises.map(({ id }) => id).sort()).toEqual(starts);
  expect(starts.map((id) => `${id}.solution`)).toEqual(solutions);
  expect(starts.length).toBeGreaterThanOrEqual(20);
  const problems: string[] = [];
  for (const { url, id } of exercises) {
    const page = readFileSync(join(docs, `${url.slice(1)}.md`), 'utf8');
    // The solution is the button, not a snippet: the editor marks what it changed.
    if (page.includes(`${id}.solution`)) problems.push(`${url}: shows the solution of ${id}`);
    const start = exampleSources(id);
    const solution = exampleSources(`${id}.solution`);
    expect([...solution.keys()].sort(), id).toEqual([...start.keys()].sort());
    if (![...solution].some(([file, text]) => text !== start.get(file)))
      problems.push(`${id}: the solution is the same as the start`);
  }
  expect(problems).toEqual([]);
});

test('every exercise solution runs, and each check passes on the solution, not on the start', async ({
  context,
}) => {
  test.setTimeout(900_000);
  const failures: string[] = [];
  let checked = 0;
  const todo = onlyChosen(exercisesByPage());
  await eachInPages(context, [...todo], async ([url, ids], page, consoleErrors) => {
    await page.goto(`${site}${url}`);
    const exercises = page.locator('.bl-exercise');
    await expect(exercises).toHaveCount(ids.length, { timeout: 30_000 });
    for (let i = 0; i < ids.length; i++) {
      if (!isChosen(ids[i]!)) continue;
      const live = exercises.nth(i).locator('.bl-live');
      const fail = (problem: string) => failures.push(`${url} ${ids[i]}: ${problem}`);
      const checks = (await live.getAttribute('data-check')) === 'true';
      const keys = (await live.getAttribute('data-keys'))?.split(' ') ?? [];
      // The start is covered by "every live example runs…"; here it must not pass its check.
      await live.scrollIntoViewIfNeeded();
      await expect(live).toHaveAttribute('data-status', /running|error/, { timeout: 45_000 });
      if (checks) {
        await pressKeys(page, live, keys);
        await page.waitForTimeout(1_000);
        if ((await live.getAttribute('data-done')) !== 'false') fail('the start passes the check');
      }
      // The task, the hint and the solution are in the panel under the dialog's preview.
      const dialog = await openCode(page, live);
      await expect(dialog.locator('.bl-dialog__panel')).toContainText(/\S/);
      const run = (await live.getAttribute('data-run')) ?? '0';
      await dialog.getByRole('button', { name: 'Solution' }).click();
      await expect(live).not.toHaveAttribute('data-run', run, { timeout: 10_000 });
      await expect(live).toHaveAttribute('data-solution', 'true');
      // The lines the solution changed are marked in the editor.
      await expect(dialog.locator('.cm-highlight-line').first()).toBeVisible();
      for (const problem of await checkExample(dialog, consoleErrors)) fail(`solution ${problem}`);
      if (checks) {
        const deadline = Date.now() + 15_000;
        while ((await live.getAttribute('data-done')) !== 'true' && Date.now() < deadline) {
          // A click on the preview, then the keys: what a reader does to try it.
          await pressKeys(page, dialog, keys);
          await page.waitForTimeout(250);
        }
        if ((await live.getAttribute('data-done')) !== 'true') fail('the solution fails the check');
        else await expect(dialog.locator('.bl-exercise__status')).toContainText('Done');
      }
      await closeCode(page);
      checked++;
    }
  });
  expect(failures).toEqual([]);
  if (todo.size === exercisesByPage().size) expect(checked).toBeGreaterThanOrEqual(20);
});

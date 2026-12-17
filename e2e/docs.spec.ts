// DOC-02, DOC-03, DOC-04: a broken example fails its check and `pnpm typecheck`; the code dialog and
// the playground work, and the playground round-trips through its share URL. The examples themselves
// are in docs-examples.spec.ts.
import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  checkExample,
  docs,
  examples,
  openCode,
  openDocs,
  setEditorText,
  siteAt,
  watchConsole,
  EDITOR,
} from './docs-shared';
import { RENDERING_RETRIES } from './tiers';

test.describe.configure({ retries: RENDERING_RETRIES });

const port = 5380;
const site = siteAt(port);
let stop: (() => void) | undefined;

test.beforeAll(async () => {
  test.setTimeout(600_000);
  stop = await openDocs(port);
});

test.afterAll(() => stop?.());

test('a broken example fails the check', async ({ page }) => {
  const consoleErrors = watchConsole(page);
  await page.goto(`${site}/behaviors/eight-directions`);
  const live = page.locator('.bl-live').first();
  expect(await checkExample(live, consoleErrors)).toEqual([]);
  // The editor lives in the dialog the example opens.
  const dialog = await openCode(page, live);
  const source = readFileSync(join(examples, 'behaviors/eight-directions.ts'), 'utf8');

  // An exception at run time.
  await setEditorText(
    page,
    dialog,
    source.replace(
      'override create() {',
      "override create() {\n    throw new Error('broken on purpose');",
    ),
  );
  let problems = await checkExample(dialog, consoleErrors);
  expect(problems.join('\n')).toContain('broken on purpose');

  // A syntax error.
  await setEditorText(page, dialog, source.replace('class Ship', 'class Ship {'));
  problems = await checkExample(dialog, consoleErrors);
  expect(problems.join('\n')).toMatch(/error: .*main\.scene\.ts/);

  // A scene that draws nothing.
  await setEditorText(
    page,
    dialog,
    "import { Scene } from '@blacklight/core';\nexport default class Empty extends Scene {}\n",
  );
  problems = await checkExample(dialog, consoleErrors);
  expect(problems).toEqual(['blank canvas']);

  // Reset brings the example back.
  const run = (await live.getAttribute('data-run'))!;
  await dialog.getByRole('button', { name: 'Reset' }).click();
  await expect(live).not.toHaveAttribute('data-run', run);
  expect(await checkExample(dialog, consoleErrors)).toEqual([]);
});

test('an example opens its code full screen, the panel under the preview', async ({ page }) => {
  await page.goto(`${site}/tutorials/camera`);
  const live = page.locator('.bl-exercise').first().locator('.bl-live');
  await live.scrollIntoViewIfNeeded();
  await expect(live).toHaveAttribute('data-status', /running|error/, { timeout: 45_000 });
  // The check of an exercise is in the popup, not on the page.
  await expect(page.locator('.bl-exercise__status')).toHaveCount(0);
  const dialog = await openCode(page, live);
  await expect(dialog.locator('.bl-exercise__status')).toBeVisible();

  // The whole screen.
  const viewport = page.viewportSize()!;
  const box = (await dialog.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(viewport.width - 1);
  expect(box.height).toBeGreaterThanOrEqual(viewport.height - 1);
  // The editor on the left of the preview, the task and the hint in the panel below it.
  const editor = (await dialog.locator('.bl-dialog__editor').boundingBox())!;
  const preview = (await dialog.locator('.bl-dialog__preview').boundingBox())!;
  const panel = (await dialog.locator('.bl-dialog__panel').boundingBox())!;
  expect(editor.x + editor.width).toBeLessThanOrEqual(preview.x);
  expect(panel.y).toBeGreaterThanOrEqual(preview.y + preview.height - 1);
  // The preview keeps the 16:9 of the game, so no black bars push the panel down.
  expect(Math.abs(preview.width / preview.height - 16 / 9)).toBeLessThan(0.02);
  // The close button is at the right edge of the bar.
  const close = (await dialog.getByRole('button', { name: 'Close' }).boundingBox())!;
  expect(box.x + box.width - (close.x + close.width)).toBeLessThan(40);
  await expect(dialog.locator('.cm-content')).toContainText('create()');
  await expect(dialog.locator('.bl-dialog__panel')).toContainText('Hint');
  // The solution is a button under the hint, not a block of code.
  const hint = (await dialog.locator('.bl-dialog__panel .bl-fold__head').first().boundingBox())!;
  const solution = (await dialog.getByRole('button', { name: 'Solution' }).boundingBox())!;
  expect(solution.y).toBeGreaterThan(hint.y);

  // Escape closes it, with the page usable again.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(live).toHaveAttribute('data-status', /running|error/, { timeout: 45_000 });
});

test('the solution button keeps the reader code and reverts to it', async ({ page }) => {
  await page.goto(`${site}/tutorials/camera`);
  const live = page.locator('.bl-exercise').first().locator('.bl-live');
  await live.scrollIntoViewIfNeeded();
  await expect(live).toHaveAttribute('data-status', /running|error/, { timeout: 45_000 });
  const dialog = await openCode(page, live);
  const editor = dialog.locator('.cm-content');

  // The reader's own version of the file.
  const start = readFileSync(join(examples, 'tutorials/camera/1-follow.ts'), 'utf8');
  await setEditorText(page, dialog, `// mine\n${start}`);
  await expect(editor).toContainText('// mine');

  await dialog.getByRole('button', { name: 'Solution' }).click();
  await expect(live).toHaveAttribute('data-solution', 'true');
  await expect(editor).not.toContainText('// mine');
  await expect(editor).toContainText('this.camera.follow(runner);');
  await expect(dialog.locator('.cm-highlight-line').first()).toBeVisible();

  // Pressing it again, now Revert, gives the reader their code back, not the starting example.
  await dialog.getByRole('button', { name: 'Revert' }).click();
  await expect(live).not.toHaveAttribute('data-solution', 'true');
  await expect(editor).toContainText('// mine');
  await expect(dialog.locator('.cm-highlight-line')).toHaveCount(0);
  await expect(live).toHaveAttribute('data-status', /running|error/, { timeout: 45_000 });
});

test('a type error in an example fails pnpm typecheck', () => {
  const broken = join(examples, 'behaviors', 'zz-typecheck-probe.ts');
  writeFileSync(
    broken,
    "import { behaviors } from '@blacklight/core';\nexport const spec = behaviors.eightDirections({ speed: 'fast' });\n",
  );
  try {
    const result = spawnSync('pnpm', ['run', 'typecheck'], {
      cwd: docs,
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
    expect(result.status).not.toBe(0);
    expect(result.stdout + result.stderr).toContain('zz-typecheck-probe.ts');
  } finally {
    rmSync(broken, { force: true });
  }
  const clean = spawnSync('pnpm', ['run', 'typecheck'], {
    cwd: docs,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  expect(clean.status, clean.stdout + clean.stderr).toBe(0);
});

test('the playground runs a project and restores it from its share URL', async ({
  page,
  browser,
}) => {
  const consoleErrors = watchConsole(page);
  await page.goto(`${site}/playground`);
  const playground = page.locator('.bl-play');
  await expect(playground).toHaveAttribute('data-status', 'running', { timeout: 45_000 });
  const preview = page.frameLocator('.bl-play iframe');
  await expect(preview.getByText('/ 12')).toBeVisible();

  // Edit the scene: fewer coins and a marker comment.
  await playground.getByRole('button', { name: 'scenes/main/main.scene.ts', exact: true }).click();
  const scene = readFileSync(join(examples, 'playground/scenes/main/main.scene.ts'), 'utf8');
  const edited = `// shared from the e2e test\n${scene.replace('total: 12', 'total: 3')}`;
  await setEditorText(page, playground, edited);
  await expect(page).toHaveURL(/#project=/, { timeout: 10_000 });
  await expect(preview.getByText('/ 3')).toBeVisible({ timeout: 45_000 });
  await expect(playground).toHaveAttribute('data-status', 'running');

  await playground.getByRole('button', { name: 'Share' }).click();
  const link = await playground.getByLabel('Link to this project').inputValue();
  expect(link).toBe(page.url());
  expect(link).toContain('#project=');
  // Done with the first page: its game would keep rendering next to the copy's (software WebGL on
  // the Windows runner, where two running previews starve each other and closing a context then
  // waited minutes).
  await page.goto('about:blank');

  // Open the link in a fresh browser context: same files, same game.
  const other = await browser.newContext();
  const copy = await other.newPage();
  const copyErrors = watchConsole(copy);
  await copy.goto(link);
  const restored = copy.locator('.bl-play');
  await expect(restored).toHaveAttribute('data-status', 'running', { timeout: 45_000 });
  await restored.getByRole('button', { name: 'scenes/main/main.scene.ts', exact: true }).click();
  await expect(restored.locator('.cm-content')).toContainText('// shared from the e2e test', {
    timeout: EDITOR,
  });
  await expect(copy.frameLocator('.bl-play iframe').getByText('/ 3')).toBeVisible();

  // A damaged link says so and falls back to the starting project.
  await copy.goto(`${site}/playground#project=not-a-project`);
  await copy.reload();
  await expect(restored).toHaveAttribute('data-link-error', /link is damaged/, {
    timeout: 15_000,
  });
  await expect(restored).toHaveAttribute('data-status', 'running', { timeout: 45_000 });
  // The game stops with the page before the context closes.
  await copy.goto('about:blank');
  await other.close();

  expect(consoleErrors).toEqual([]);
  expect(copyErrors).toEqual([]);
});

test('the docs load nothing from other origins', async ({ page }) => {
  const outside: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname) && !/^(data|blob):/.test(url.protocol))
      outside.push(request.url());
  });
  for (const path of ['/', '/guide/getting-started', '/playground', '/api/']) {
    await page.goto(`${site}${path}`);
    await page.waitForLoadState('networkidle');
  }
  expect(outside).toEqual([]);
});

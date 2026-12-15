// Blacklight Hub's window in Chromium, against its pretend Rust side (packages/hub/src/mock): every
// page and the main flows (create a project, run it, build, the market and a project's content,
// change the engine version, settings). The Rust side has its own tests (`pnpm --filter blacklight-hub test:rust`);
// the Tauri window itself is in MANUAL_TESTS.md. HUB_SHOTS=<dir> also saves a screenshot of every
// state at 360 and 1200 px.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const PORT = 5299;
const BASE = `http://localhost:${PORT}/`;
const shots = process.env.HUB_SHOTS;
let server: ChildProcess | undefined;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  const shell = process.platform === 'win32';
  server = spawn('pnpm', ['exec', 'vite', '--port', String(PORT), '--strictPort'], {
    cwd: join(import.meta.dirname, '..', 'packages', 'hub'),
    shell,
    detached: !shell,
    stdio: 'ignore',
  });
  for (let i = 0; i < 120; i++) {
    if (
      await fetch(BASE).then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('The hub page did not start on port 5299.');
});

test.afterAll(() => {
  if (!server?.pid) return;
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/T', '/F']);
    else process.kill(-server.pid, 'SIGTERM');
  } catch {
    // Already gone.
  }
});

let shot = 1;
async function capture(page: Page, name: string, reopen?: () => Promise<void>): Promise<void> {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  for (const width of [360, 1200]) {
    await page.setViewportSize({ width, height: width < 500 ? 760 : 820 });
    await page.waitForTimeout(450);
    // A resize closes menus and popups: open them again for the picture
    if (reopen) {
      await reopen();
      await page.waitForTimeout(400);
    }
    await page.screenshot({
      path: join(shots, `${String(shot).padStart(2, '0')}-${name}-${width}.png`),
    });
  }
  shot++;
  await page.setViewportSize({ width: 1200, height: 820 });
}

async function open(page: Page, path: string): Promise<void> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1200, height: 820 });
  await page.goto(BASE + path);
  await expect(page.locator('.page')).toBeVisible();
  expect(errors).toEqual([]);
}

test('projects: the list, then the empty state', async ({ page }) => {
  await open(page, '#/');
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
  await expect(page.locator('.project')).toHaveCount(3);
  await expect(page.locator('.project').first()).toContainText('Engine 1.4.0 (vendored)');
  await expect(page.locator('.project', { hasText: 'Rain Letters' })).toContainText(
    'Not installed',
  );
  await capture(page, 'projects');
  await open(page, '?empty#/');
  await expect(page.getByRole('heading', { name: 'No projects yet' })).toBeVisible();
  await capture(page, 'projects-empty');
});

test('new project: a template and a version, then its install runs', async ({ page }) => {
  await open(page, '#/');
  await page.getByRole('button', { name: 'New project' }).click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Folder name').fill('bad name');
  await expect(dialog.getByRole('button', { name: 'Create' })).toBeDisabled();
  await dialog.getByLabel(/Folder name|Letters/).fill('space-race');
  await capture(page, 'new-project-dialog');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/#\/projects\//);
  await expect(page.locator('.task').first()).toContainText('pnpm install');
  await expect(page.locator('.task').first()).toContainText('Done', { timeout: 10_000 });
});

test('a project: dev server, check, menu', async ({ page }) => {
  await open(page, '#/projects/numx');
  await expect(page.getByRole('heading', { name: 'NumX' })).toBeVisible();
  await page.getByRole('button', { name: 'Start dev server' }).click();
  await expect(page.getByRole('button', { name: 'Open in browser' })).toBeVisible();
  await expect(page.locator('.output').first()).toContainText('http://localhost:5173/');
  await capture(page, 'project-running');
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.locator('.task').first()).toContainText('Stopped');
  const more = page.getByRole('button', { name: 'More' });
  await more.click();
  await capture(page, 'project-menu', async () => {
    if (!(await page.getByRole('menu').isVisible())) await more.click();
  });
  // A screenshot's resize closes the menu
  const check = page.getByRole('menuitem', { name: 'Check the project' });
  if (!(await check.isVisible())) await page.getByRole('button', { name: 'More' }).click();
  await check.click();
  await expect(page.getByRole('heading', { name: 'Check' })).toBeVisible();
  await expect(page.locator('.output').last()).toContainText('No problem found.', {
    timeout: 10_000,
  });
});

test('a project that is not installed asks for the install first', async ({ page }) => {
  await open(page, '#/projects/novel');
  await expect(page.getByText('Install the packages before the first run.')).toBeVisible();
  await capture(page, 'project-not-installed');
  await page.getByRole('button', { name: 'Install', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Start dev server' })).toBeVisible({
    timeout: 10_000,
  });
});

test('content of a project: add a module from the market, remove one', async ({ page }) => {
  // The old address of the tab still opens it
  await open(page, '#/projects/party/plugins');
  await expect(page.getByRole('heading', { name: 'Modules' })).toBeVisible();
  await expect(page.locator('.row', { hasText: 'http' }).locator('.plugin-icon img')).toBeVisible();
  await page.getByRole('combobox', { name: 'Item' }).click();
  await page.getByRole('option', { name: /sqlite/ }).click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.locator('.task')).toContainText('pnpm exec blacklight add sqlite');
  await expect(page.locator('.task')).toContainText('Done', { timeout: 10_000 });
  await expect(page.locator('.row', { hasText: 'sqlite' })).toBeVisible();
  await capture(page, 'project-plugins');
  await page.getByRole('button', { name: 'Remove sqlite' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page.locator('.task')).toContainText('remove sqlite');
});

test('content of a project: copied assets, removed, and removed anyway when changed', async ({
  page,
}) => {
  await open(page, '#/projects/party/content');
  await expect(page.getByRole('heading', { name: 'Assets and objects' })).toBeVisible();
  const copied = page.locator('.row.copied');
  await expect(copied).toHaveCount(2);
  await expect(copied.first()).toContainText('assets/kenney-ui');
  await capture(page, 'project-content');
  await page.getByRole('button', { name: 'Remove kenney-ui' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.locator('.task')).toContainText('remove kenney-ui');
  await expect(copied).toHaveCount(1, { timeout: 10_000 });
  // mii-pack's files changed since it was copied: the CLI refuses, the hub offers to go on
  await page.getByRole('button', { name: 'Remove mii-pack' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.locator('.task')).toContainText('Failed', { timeout: 10_000 });
  await expect(page.locator('.output')).toContainText('--force');
  const anyway = page.getByRole('button', { name: 'Remove anyway' });
  await expect(anyway).toBeVisible();
  await capture(page, 'project-content-changed');
  await anyway.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove anyway' }).click();
  await expect(page.locator('.task')).toContainText('remove mii-pack --force');
  await expect(copied).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByText('Nothing copied from the market yet.')).toBeVisible();
});

test('builds: a target, its output', async ({ page }) => {
  await open(page, '#/projects/party/builds');
  await page.getByRole('radio', { name: /Windows/ }).click();
  await page.getByRole('button', { name: 'Build for Windows' }).click();
  await expect(page.locator('.task')).toContainText('build --target win');
  await expect(page.locator('.task')).toContainText('Done', { timeout: 10_000 });
  await capture(page, 'project-build');
});

test('engine: change the version of a project', async ({ page }) => {
  await open(page, '#/projects/numx/engine');
  await expect(page.getByRole('heading', { name: 'Engine version' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Latest: 1.6.0' })).toBeVisible();
  await capture(page, 'project-engine');
  await page.getByRole('button', { name: 'Change' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Upgrade' }).click();
  await expect(page.locator('.task')).toContainText('upgrade 1.6.0');
  await expect(page.locator('.page-title')).toContainText('Engine 1.6.0', { timeout: 10_000 });
});

test('market: tabs, kind filter, search, previews', async ({ page }) => {
  // Plugins was the page's name before the market: its address still leads there
  await open(page, '#/plugins');
  await expect(page).toHaveURL(/#\/market$/);
  await expect(page.getByRole('heading', { name: 'Market' })).toBeVisible();
  const items = page.locator('.item');
  await expect(items).toHaveCount(10);
  // Verified is sorted by name, and shows no "Not reviewed" chip
  await expect(items.first()).toContainText('accounts-oidc');
  await expect(page.getByText('Not reviewed')).toHaveCount(0);
  await expect(
    page.locator('.item', { hasText: 'sqlite' }).locator('.plugin-icon img'),
  ).toHaveAttribute('src', /^data:image\/svg\+xml;base64,/);
  // A preview comes through the Rust side, after the card shows
  await expect(
    page.locator('.item', { hasText: 'kenney-ui' }).locator('.preview img'),
  ).toBeVisible();
  await capture(page, 'market');
  await page.getByLabel('Search').fill('overlay');
  await expect(items).toHaveCount(1);
  await expect(page.locator('.item .plugin-icon img')).toHaveCount(0);
  await page.getByLabel('Search').fill('');
  await page.getByRole('radio', { name: 'Templates' }).click();
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText('dungeon-crawler');
  await expect(items.first().getByRole('button', { name: 'New project' })).toBeVisible();
  await page.getByRole('radio', { name: 'Assets' }).click();
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText('Assets');
  await page.getByRole('radio', { name: 'All' }).click();
  // Community: the note, a chip on each card, the most downloaded first
  await page.getByRole('button', { name: 'Community' }).click();
  await expect(page).toHaveURL(/#\/market\/community$/);
  await expect(page.getByText('Listed automatically from npm and GitHub')).toBeVisible();
  await expect(items).toHaveCount(4);
  await expect(items.first()).toContainText('rhythm-starter');
  await expect(items.first()).toContainText('1.2k');
  await expect(page.locator('.item .chip', { hasText: 'Not reviewed' })).toHaveCount(4);
  await expect(items.first().locator('.preview img')).toBeVisible();
  await capture(page, 'market-community');
});

test('market: a community item asks before it is added', async ({ page }) => {
  await open(page, '#/market/community');
  await page
    .locator('.item', { hasText: 'mii-pack' })
    .getByRole('button', { name: 'Add to a project' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Add mii-pack' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Not reviewed: mii-pack is listed automatically.');
  await expect(dialog).toContainText('assets/mii-pack/');
  // Party Night has it already; NumX is chosen
  await expect(dialog.getByRole('combobox', { name: 'Project' })).toContainText('NumX');
  await capture(page, 'market-add-community', async () => {
    if (!(await dialog.isVisible()))
      await page
        .locator('.item', { hasText: 'mii-pack' })
        .getByRole('button', { name: 'Add to a project' })
        .click();
  });
  await dialog.getByRole('button', { name: 'Add anyway' }).click();
  await expect(page).toHaveURL(/#\/projects\/numx\/content$/);
  await expect(page.locator('.task')).toContainText('pnpm exec blacklight add mii-pack --yes');
  await expect(page.locator('.task')).toContainText('Done', { timeout: 10_000 });
  await expect(page.locator('.row.copied', { hasText: 'mii-pack' })).toContainText(
    'assets/mii-pack',
  );
});

test('market: a verified module is added without the warning', async ({ page }) => {
  await open(page, '#/market');
  await page
    .locator('.item', { hasText: 'sqlite' })
    .getByRole('button', { name: 'Add to a project' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Add sqlite' });
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toContainText('Not reviewed');
  await expect(dialog.getByRole('button', { name: 'Add', exact: true })).toBeVisible();
  await capture(page, 'market-add');
});

test('market: a template starts a new project with it chosen', async ({ page }) => {
  await open(page, '#/market/community');
  await page
    .locator('.item', { hasText: 'rhythm-starter' })
    .getByRole('button', { name: 'New project' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('combobox', { name: 'Template' })).toContainText('rhythm-starter');
  await expect(dialog).toContainText('Not reviewed: rhythm-starter');
  await capture(page, 'market-new-project', async () => {
    if (!(await dialog.isVisible()))
      await page
        .locator('.item', { hasText: 'rhythm-starter' })
        .getByRole('button', { name: 'New project' })
        .click();
  });
  await dialog.getByLabel('Folder name').fill('beat-game');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/#\/projects\//);
  await expect(page.locator('.task').first()).toContainText('pnpm install');
});

test('versions: the releases, and offline', async ({ page }) => {
  await open(page, '#/versions');
  await expect(page.locator('.release')).toHaveCount(4);
  await expect(page.locator('.release').first()).toContainText('Latest');
  await expect(page.locator('.release', { hasText: '1.4.0' })).toContainText('Used by NumX');
  await capture(page, 'versions');
  await open(page, '?offline#/versions');
  await expect(page.getByText('GitHub could not be reached.')).toBeVisible();
  await expect(
    page.locator('.snackbar, [role=status]').filter({ hasText: 'Cannot reach' }).first(),
  ).toBeVisible();
  await capture(page, 'versions-offline');
});

test('settings: projects folder, tools, about', async ({ page }) => {
  await open(page, '#/settings');
  await expect(page.locator('.row', { hasText: 'Node.js' })).toContainText('24.22.3');
  await expect(page.getByText('Blacklight Hub', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Appearance' })).toHaveCount(0);
  await capture(page, 'settings');
  await open(page, '?missing-tools#/settings');
  await expect(page.locator('.row', { hasText: 'VS Code' })).toContainText(
    'Needed by Open in VS Code',
  );
  await expect(
    page.locator('.row', { hasText: 'VS Code' }).getByRole('button', { name: 'Get it' }),
  ).toBeVisible();
  await capture(page, 'settings-missing-tools');
});

// Runs the extension's integration tests inside VS Code (@vscode/test-electron) against a copy of
// the tooling fixture game. On Linux it re-runs itself under `xvfb-run`.
//
//   pnpm --filter blacklight-vscode test:integration
//
// VSCODE_EXECUTABLE=/path/to/code uses an installed VS Code instead of downloading one into
// .vscode-test/ (about 150 MB).
// BLACKLIGHT_TEST_ONLY=tile runs only the tests whose name holds that text.
// BLACKLIGHT_TEST_BROWSER=/path/to/chrome also runs the tile map editor against a real game, in a
// headless browser; without it that test says it did not run.
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runTests } from '@vscode/test-electron';

const here = resolve(import.meta.dirname, '..');
const repo = resolve(here, '..', '..');

// Linux: always on a virtual display, so no VS Code window opens on the desktop of the person
// running the tests. Setting DISPLAY alone is not enough: in a Wayland session Electron finds the
// compositor's socket through XDG_RUNTIME_DIR and ignores it, so both are replaced.
// BLACKLIGHT_SHOW_WINDOWS=1 runs the tests on the real screen.
if (
  process.platform === 'linux' &&
  !process.env.BLACKLIGHT_VIRTUAL_DISPLAY &&
  !process.env.BLACKLIGHT_SHOW_WINDOWS
) {
  const runtime = mkdtempSync('/tmp/blvsc-run-');
  const env = {
    ...process.env,
    BLACKLIGHT_VIRTUAL_DISPLAY: '1',
    XDG_RUNTIME_DIR: runtime,
    XDG_SESSION_TYPE: 'x11',
  };
  delete env.WAYLAND_DISPLAY;
  delete env.DISPLAY;
  const result = spawnSync('xvfb-run', ['-a', process.execPath, ...process.argv.slice(1)], {
    stdio: 'inherit',
    env,
  });
  rmSync(runtime, { recursive: true, force: true });
  if (result.error) {
    console.error(
      'xvfb-run is missing: install Xvfb to run the VS Code tests on a virtual display, or set BLACKLIGHT_SHOW_WINDOWS=1 to run them on your screen.',
    );
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

const fixture = join(repo, 'e2e', 'fixtures', 'tooling');
const cli = join(repo, 'packages', 'cli', 'dist', 'cli.js');
for (const [path, hint] of [
  [join(here, 'dist', 'extension.cjs'), 'pnpm --filter blacklight-vscode build'],
  [join(here, 'dist-test', 'suite.cjs'), 'pnpm --filter blacklight-vscode build'],
  [cli, 'pnpm --filter @blacklight/cli build'],
  [join(fixture, 'node_modules'), 'pnpm install'],
]) {
  if (!existsSync(path)) {
    console.error(`Missing ${path}: run \`${hint}\` first.`);
    process.exit(1);
  }
}

const work = mkdtempSync(join(tmpdir(), 'blacklight-vscode-'));
// VS Code listens on a Unix socket inside its user-data folder, and macOS caps socket paths at
// 104 bytes: under the runner's /var/folders/…/T/ the path ran over (listen EINVAL). /tmp is short.
const userData = mkdtempSync(join(process.platform === 'win32' ? tmpdir() : '/tmp', 'blvsc-'));
const workspace = join(work, 'game');
cpSync(fixture, workspace, {
  recursive: true,
  filter: (path) => !/node_modules|\.blacklight|dist/.test(path.slice(fixture.length)),
});
linkNodeModules(join(fixture, 'node_modules'), join(workspace, 'node_modules'));

/**
 * One link per installed package, to its real folder (same as e2e/link.ts). A single junction to
 * the whole node_modules breaks on Windows: pnpm links workspace packages with relative paths,
 * which Windows resolves from the path it was reached through, i.e. next to the copy.
 */
function linkNodeModules(from, to) {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.name === '.vite') continue;
    const source = join(from, entry.name);
    if (entry.isDirectory() && entry.name.startsWith('@')) {
      linkNodeModules(source, join(to, entry.name));
      continue;
    }
    const target = realpathSync(source);
    if (statSync(target).isDirectory()) symlinkSync(target, join(to, entry.name), 'junction');
    else copyFileSync(target, join(to, entry.name));
  }
}

let code = 0;
try {
  await runTests({
    ...(process.env.VSCODE_EXECUTABLE && { vscodeExecutablePath: process.env.VSCODE_EXECUTABLE }),
    cachePath: join(here, '.vscode-test'),
    extensionDevelopmentPath: here,
    extensionTestsPath: join(here, 'dist-test', 'suite.cjs'),
    extensionTestsEnv: {
      BLACKLIGHT_VSCODE_TEST: '1',
      BLACKLIGHT_TEST_WORKSPACE: workspace,
      BLACKLIGHT_CLI: cli,
    },
    launchArgs: [
      workspace,
      '--disable-extensions',
      '--disable-workspace-trust',
      '--skip-welcome',
      '--skip-release-notes',
      '--disable-gpu',
      '--no-sandbox',
      ...(process.env.BLACKLIGHT_VIRTUAL_DISPLAY ? ['--ozone-platform=x11'] : []),
      '--user-data-dir',
      userData,
    ],
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  code = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
  rmSync(userData, { recursive: true, force: true });
}
process.exit(code);

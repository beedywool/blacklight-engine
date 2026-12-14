import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  cliCommand,
  configModules,
  gameModules,
  moduleIcon,
  satisfies,
  sourceOf,
} from '../../src/core/modules';

describe('module sources', () => {
  it('tells official, registry, folder, git, tarball and workspace modules apart', () => {
    expect(sourceOf('@blacklight/module-sqlite', '^1.1.0')).toBe('official');
    expect(sourceOf('@blacklight/module-sqlite', 'link:../engine/modules/sqlite')).toBe('official');
    expect(sourceOf('blacklight-module-chat', '^2.0.0')).toBe('registry');
    expect(sourceOf('blacklight-module-chat', 'link:../chat')).toBe('folder');
    expect(sourceOf('blacklight-module-chat', 'file:../chat')).toBe('folder');
    expect(sourceOf('blacklight-module-chat', 'github:me/chat')).toBe('git');
    expect(sourceOf('blacklight-module-chat', 'git+ssh://git@host/me/chat.git')).toBe('git');
    expect(sourceOf('blacklight-module-chat', 'me/chat#v2')).toBe('git');
    expect(sourceOf('blacklight-module-chat', 'https://x.dev/chat-2.0.0.tgz')).toBe('tarball');
    expect(sourceOf('blacklight-module-chat', 'file:./vendor/chat-2.0.0.tgz')).toBe('folder');
    expect(sourceOf('blacklight-module-chat', 'workspace:*')).toBe('workspace');
    expect(sourceOf('blacklight-module-chat', undefined)).toBe('missing');
  });

  it('checks engine ranges', () => {
    expect(satisfies('1.4.2', '>=1.0.0 <2.0.0')).toBe(true);
    expect(satisfies('2.0.0', '>=1.0.0 <2.0.0')).toBe(false);
    expect(satisfies('1.4.2', '^1.2.0')).toBe(true);
    expect(satisfies('1.1.9', '^1.2.0')).toBe(false);
    expect(satisfies('0.3.1', '^0.3.0')).toBe(true);
    expect(satisfies('0.4.0', '^0.3.0')).toBe(false);
    expect(satisfies('1.2.9', '~1.2.0')).toBe(true);
    expect(satisfies('1.3.0', '~1.2.0')).toBe(false);
    expect(satisfies('1.3.0', '1.x')).toBe(true);
    expect(satisfies('3.0.0', '^1.0.0 || ^3.0.0')).toBe(true);
    expect(satisfies('1.0.0', '*')).toBe(true);
    expect(satisfies('1.0.0', 'latest')).toBeUndefined();
  });

  it('reads the modules of game.config.ts with their line', () => {
    const source = `import { defineConfig } from '@blacklight/core';\nexport default defineConfig({\n  title: 'X',\n  modules: {\n    sqlite: { database: 'save.db' },\n    'cloud-save': {},\n  },\n});\n`;
    expect(configModules(ts, source)).toEqual([
      { name: 'sqlite', text: "{ database: 'save.db' }", line: 4 },
      { name: 'cloud-save', text: '{}', line: 5 },
    ]);
    expect(configModules(ts, 'export default defineConfig({ title: "X" });')).toEqual([]);
  });
});

describe('gameModules', () => {
  let root: string;
  const write = (file: string, text: string) => {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  const pkg = (name: string, json: object) =>
    write(`node_modules/${name}/package.json`, JSON.stringify({ name, ...json }));

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'bl-modules-'));
    write(
      'game.config.ts',
      `export default defineConfig({\n  modules: { sqlite: {}, chat: { room: 'lobby' }, score: {}, ghost: {} },\n});\n`,
    );
    write(
      'package.json',
      JSON.stringify({
        dependencies: {
          '@blacklight/core': '^1.4.0',
          '@blacklight/module-sqlite': '^1.1.0',
          'blacklight-module-chat': 'github:me/chat',
          'blacklight-module-hello': 'link:../hello',
        },
      }),
    );
    pkg('@blacklight/core', { version: '1.4.0' });
    pkg('@blacklight/module-sqlite', {
      version: '1.1.0',
      blacklight: { module: 'sqlite', engine: '>=1.0.0 <2.0.0', permissions: ['storage'] },
    });
    pkg('blacklight-module-chat', {
      version: '0.2.0',
      blacklight: { module: 'chat', engine: '^2.0.0' },
    });
    write('node_modules/blacklight-module-chat/README.md', '# chat');
    pkg('blacklight-module-hello', { version: '0.3.0', blacklight: { module: 'hello' } });
    write('modules/score/score.module.ts', 'export default {};');
    write('modules/extra/extra.module.ts', 'export default {};');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('lists enabled and installed modules with their source, engine check and problems', () => {
    const modules = gameModules(ts, root);
    const by = Object.fromEntries(modules.map((m) => [m.name, m]));
    expect(modules.map((m) => m.name)).toEqual([
      'sqlite',
      'chat',
      'score',
      'ghost',
      'hello',
      'extra',
    ]);
    expect(by.extra).toMatchObject({ source: 'game', enabled: false });
    expect(by.sqlite).toMatchObject({
      package: '@blacklight/module-sqlite',
      version: '1.1.0',
      source: 'official',
      engineOk: true,
      enabled: true,
      configText: '{}',
      configLine: 1,
      permissions: ['storage'],
      problems: [],
    });
    expect(by.chat).toMatchObject({
      source: 'git',
      engineOk: false,
      configText: "{ room: 'lobby' }",
    });
    expect(by.chat!.readme).toBe(join(root, 'node_modules/blacklight-module-chat/README.md'));
    expect(by.chat!.problems[0]).toMatch(/Needs engine \^2\.0\.0.*1\.4\.0/);
    expect(by.score).toMatchObject({ source: 'game', folder: join(root, 'modules/score') });
    expect(by.ghost).toMatchObject({ source: 'missing', enabled: true });
    expect(by.ghost!.problems[0]).toMatch(/blacklight add ghost/);
    expect(by.hello).toMatchObject({ source: 'folder', enabled: false });
    expect(by.hello!.problems[0]).toMatch(/not listed under `modules`/);
  });

  it('finds the icon image of each module: declared, or an icon file of its folder', () => {
    pkg('blacklight-module-chat', {
      version: '0.2.0',
      blacklight: { module: 'chat', icon: 'media/chat.svg' },
    });
    write('node_modules/blacklight-module-chat/media/chat.svg', '<svg/>');
    pkg('blacklight-module-hello', {
      version: '0.3.0',
      blacklight: { module: 'hello', icon: 'rocket' },
    });
    write('node_modules/blacklight-module-hello/icon.png', 'png');
    write('modules/score/icon.png', 'png');
    const by = Object.fromEntries(gameModules(ts, root).map((m) => [m.name, m.icon]));
    expect(by.chat).toBe(join(root, 'node_modules/blacklight-module-chat/media/chat.svg'));
    // Not an image path: the icon file of the folder.
    expect(by.hello).toBe(join(root, 'node_modules/blacklight-module-hello/icon.png'));
    expect(by.score).toBe(join(root, 'modules/score/icon.png'));
    // No image: the view shows the official module's or the default one.
    expect(by.sqlite).toBeUndefined();
    expect(by.extra).toBeUndefined();
    expect(moduleIcon(join(root, 'x'), '../../secret.svg')).toBeUndefined();
  });
});

describe('cliCommand', () => {
  it("runs the CLI with the game's package manager and quotes odd arguments", () => {
    const root = mkdtempSync(join(tmpdir(), 'bl-cli-'));
    try {
      expect(cliCommand(root, ['add', 'sqlite'])).toBe('npx blacklight add sqlite');
      writeFileSync(join(root, 'pnpm-lock.yaml'), '');
      expect(cliCommand(root, ['add', 'github:me/chat#v2'])).toBe(
        'pnpm exec blacklight add github:me/chat#v2',
      );
      expect(cliCommand(root, ['add', "/home/me/My Module's"])).toBe(
        "pnpm exec blacklight add '/home/me/My Module'\\''s'",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { validatePackage, type PackageJson } from '@blacklight/registry';
import { afterEach, describe, expect, it } from 'vitest';
import { createModule, moduleFiles, MODULE_TOOL_VERSIONS } from '../src/commands/create-module';
import { addAnyModule, addModuleFrom, removeModule } from '../src/commands/registry';
import { spawnSync } from 'node:child_process';
import {
  allowGitBuild,
  folderSpec,
  gitCloneTarget,
  moduleSource,
  peekGitPackage,
  removeFromConfig,
} from '../src/commands/sources';
import { resolveModules } from '../src/modules';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** No git access in unit tests: the source's name is learnt from package.json after the install. */
const noGit = () => undefined;

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'blacklight-sources-'));
  dirs.push(dir);
  return dir;
}

function writeJson(file: string, data: unknown): void {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8')) as T;
}

/** A pnpm game on engine 1.4.0 with an empty game.config.ts. */
function game(): string {
  const root = temp();
  writeJson(join(root, 'package.json'), {
    name: 'g',
    dependencies: { '@blacklight/core': 'link:../engine/packages/core' },
  });
  writeJson(join(root, 'node_modules/@blacklight/core/package.json'), {
    name: '@blacklight/core',
    version: '1.4.0',
  });
  writeFileSync(join(root, 'pnpm-lock.yaml'), '');
  writeFileSync(
    join(root, 'game.config.ts'),
    "import { defineConfig } from '@blacklight/core';\n\nexport default defineConfig({\n  name: 'G',\n  entry: 'title',\n});\n",
  );
  return root;
}

function modulePackage(name: string, module: string | undefined, extra: object = {}): PackageJson {
  return {
    name,
    version: '0.3.0',
    description: 'A module.',
    license: 'MIT',
    exports: { '.': './dist/index.js' },
    ...(module
      ? { blacklight: { module, engine: '^1.0.0', platforms: ['web'], permissions: [], ...extra } }
      : {}),
  };
}

/** A built module package folder. */
function moduleFolder(pkg: PackageJson): string {
  const dir = temp();
  writeJson(join(dir, 'package.json'), pkg);
  mkdirSync(join(dir, 'dist'));
  writeFileSync(join(dir, 'dist/index.js'), 'export const x = 1;\n');
  return dir;
}

/**
 * A fake package manager: `add` writes the dependency to package.json and the package into
 * node_modules (`packages` maps what it receives to the package it installs), `remove` undoes it.
 */
function fakePm(root: string, packages: Record<string, PackageJson>) {
  const runs: string[][] = [];
  const run = (command: string, args: string[]) => {
    runs.push([command, ...args]);
    const manifestFile = join(root, 'package.json');
    const manifest = readJson<{ dependencies: Record<string, string> }>(manifestFile);
    const [verb, target] = args;
    if (verb === 'add') {
      const pkg = packages[target!];
      if (!pkg) throw new Error(`fake pm: nothing for ${target}`);
      const at = target!.indexOf('@', 1);
      manifest.dependencies[pkg.name!] =
        at > 0 && target!.startsWith(pkg.name!) ? target!.slice(at + 1) : target!;
      writeJson(join(root, 'node_modules', ...pkg.name!.split('/'), 'package.json'), pkg);
    } else if (verb === 'remove') {
      delete manifest.dependencies[target!];
      rmSync(join(root, 'node_modules', ...target!.split('/')), { recursive: true, force: true });
    }
    writeJson(manifestFile, manifest);
  };
  return { runs, run };
}

describe('moduleSource', () => {
  it('tells folders, tarballs, git and npm specs from registry names', () => {
    expect(moduleSource('../my-module')).toEqual({ kind: 'folder', path: '../my-module' });
    expect(moduleSource('./m')).toEqual({ kind: 'folder', path: './m' });
    expect(moduleSource('/abs/m')).toEqual({ kind: 'folder', path: '/abs/m' });
    expect(moduleSource('C:\\games\\m')).toEqual({ kind: 'folder', path: 'C:\\games\\m' });
    expect(moduleSource('file:../m')).toEqual({ kind: 'folder', path: '../m' });
    expect(moduleSource('./m-0.1.0.tgz')).toEqual({ kind: 'tarball', spec: './m-0.1.0.tgz' });
    expect(moduleSource('https://example.com/m-1.0.0.tgz')).toMatchObject({ kind: 'tarball' });
    for (const git of [
      'github:me/blacklight-module-chat',
      'github:me/repo#v1.0.0',
      'github:me/repo#path:/packages/chat',
      'git+ssh://git@github.com/me/repo.git',
      'git+https://github.com/me/repo.git#main',
      'https://github.com/me/repo',
    ]) {
      expect(moduleSource(git)).toEqual({ kind: 'git', spec: git });
    }
    expect(moduleSource('blacklight-module-chat@1.2.0')).toEqual({
      kind: 'npm',
      spec: 'blacklight-module-chat@1.2.0',
      package: 'blacklight-module-chat',
    });
    expect(moduleSource('@me/blacklight-module-chat')).toMatchObject({
      kind: 'npm',
      package: '@me/blacklight-module-chat',
    });
    // Registry names stay registry names.
    for (const name of [
      'sqlite',
      'cloud-save',
      'blacklight-module-chat',
      '@blacklight/module-http',
    ]) {
      expect(moduleSource(name)).toBeUndefined();
    }
  });
});

describe('removeFromConfig', () => {
  it('removes an entry wherever it is, with its comma', () => {
    expect(removeFromConfig('modules: { http: {}, sqlite: {} },', 'sqlite')).toBe(
      'modules: { http: {} },',
    );
    expect(removeFromConfig('modules: { http: {}, sqlite: {} },', 'http')).toBe(
      'modules: { sqlite: {} },',
    );
    expect(removeFromConfig('modules: { sqlite: { path: "a,b" } },', 'sqlite')).toBe(
      'modules: {},',
    );
    const multi =
      "  modules: {\n    http: {},\n    'cloud-save': { slots: [1, 2] },\n    chat: {}\n  },\n";
    expect(removeFromConfig(multi, 'cloud-save')).toBe(
      '  modules: {\n    http: {},\n    chat: {}\n  },\n',
    );
    expect(removeFromConfig(multi, 'chat')).toBe(
      "  modules: {\n    http: {},\n    'cloud-save': { slots: [1, 2] }\n  },\n",
    );
    expect(removeFromConfig(multi, 'missing')).toBe(multi);
    expect(removeFromConfig("name: 'G',", 'chat')).toBe("name: 'G',");
  });
});

describe('folderSpec', () => {
  it('links a folder relative to the game, symlinks resolved on both sides', () => {
    // macOS: the temp folder is /var/..., a symlink to /private/var/...; the game is named
    // through the symlink, the module by its real path, as sourceFolder returns it.
    const real = temp();
    const link = join(temp(), 'link');
    symlinkSync(real, link, 'junction');
    mkdirSync(join(real, 'game'));
    mkdirSync(join(real, 'mod'));
    expect(folderSpec('pnpm', join(link, 'game'), realpathSync(join(real, 'mod')))).toBe(
      'link:../mod',
    );
    // A folder not created yet, both named through the symlink.
    expect(folderSpec('npm', join(link, 'game'), join(link, 'game', 'modules', 'x'))).toBe(
      'file:./modules/x',
    );
  });
});

describe('blacklight add <source>', () => {
  it('links a module folder, configures it and finds it by its manifest', async () => {
    const root = game();
    const folder = moduleFolder(modulePackage('my-mii', 'mii'));
    const spec = `link:${relative(root, folder).replaceAll('\\', '/')}`;
    const pm = fakePm(root, { [`my-mii@${spec}`]: modulePackage('my-mii', 'mii') });
    const lines: string[] = [];
    const result = await addAnyModule({
      root,
      source: folder,
      run: pm.run,
      readGit: noGit,
      log: (l) => lines.push(l),
    });
    expect(pm.runs).toEqual([['pnpm', 'add', `my-mii@${spec}`]]);
    expect(result.configured).toEqual(['mii']);
    expect(readFileSync(join(root, 'game.config.ts'), 'utf8')).toContain('modules: { mii: {} }');
    expect(lines.join('\n')).toContain('mii (my-mii 0.3.0, from');
    // Not named blacklight-module-*: the build still finds it through its manifest.
    expect(resolveModules(root, ['mii'])).toEqual([
      { name: 'mii', source: 'my-mii', label: 'my-mii', local: false },
    ]);
  });

  it('refuses a folder that is not a module, or not built, before installing anything', async () => {
    const root = game();
    const pm = fakePm(root, {});
    const plain = moduleFolder(modulePackage('lodash-ish', undefined));
    await expect(
      addModuleFrom({ root, source: plain, run: pm.run, readGit: noGit }),
    ).rejects.toThrow(
      /lodash-ish is not a Blacklight module: its package.json has no "blacklight"/,
    );
    const unbuilt = moduleFolder(modulePackage('blacklight-module-x', 'x'));
    rmSync(join(unbuilt, 'dist'), { recursive: true });
    await expect(
      addModuleFrom({ root, source: unbuilt, run: pm.run, readGit: noGit }),
    ).rejects.toThrow(
      /blacklight-module-x is not built: \.\/dist\/index\.js does not exist\. Run its build/,
    );
    expect(pm.runs).toEqual([]);
  });

  it('learns the package of a git source from package.json and configures its module', async () => {
    const root = game();
    const source = 'github:me/blacklight-module-chat#v0.3.0';
    const pm = fakePm(root, { [source]: modulePackage('blacklight-module-chat', 'chat') });
    const result = await addAnyModule({ root, source, run: pm.run, readGit: noGit });
    expect(pm.runs).toEqual([['pnpm', 'add', source]]);
    expect(result.modules.map((m) => [m.name, m.package])).toEqual([
      ['chat', 'blacklight-module-chat'],
    ]);
    expect(readFileSync(join(root, 'game.config.ts'), 'utf8')).toContain('modules: { chat: {} }');
  });

  it('removes again a package that is no module, clashes or needs another engine', async () => {
    const root = game();
    const tarball = './left-pad-1.0.0.tgz';
    const pm = fakePm(root, {
      [tarball]: modulePackage('left-pad', undefined),
      'github:me/other-score': modulePackage('other-score', 'score'),
      'github:me/future': modulePackage('blacklight-module-future', 'future', { engine: '^2.0.0' }),
      'github:me/sql': modulePackage('blacklight-module-sql', 'sqlite'),
    });
    await expect(
      addModuleFrom({ root, source: tarball, run: pm.run, readGit: noGit }),
    ).rejects.toThrow(/left-pad is not a Blacklight module.*It was removed again\./s);
    mkdirSync(join(root, 'modules/score'), { recursive: true });
    writeFileSync(join(root, 'modules/score/score.module.ts'), '');
    await expect(
      addModuleFrom({ root, source: 'github:me/other-score', run: pm.run, readGit: noGit }),
    ).rejects.toThrow(/already has a module named "score" \(modules\/score\/score\.module\.ts\)/);
    await expect(
      addModuleFrom({ root, source: 'github:me/future', run: pm.run, readGit: noGit }),
    ).rejects.toThrow(
      /supports @blacklight\/core \^2\.0\.0, but this game uses 1\.4\.0\. .*--force/,
    );
    await expect(
      addModuleFrom({ root, source: 'github:me/sql', run: pm.run, readGit: noGit }),
    ).rejects.toThrow(/"sqlite" is an official module name/);
    expect(pm.runs.filter(([, verb]) => verb === 'remove').map((r) => r[2])).toEqual([
      'left-pad',
      'other-score',
      'blacklight-module-future',
      'blacklight-module-sql',
    ]);
    expect(
      Object.keys(readJson<{ dependencies: object }>(join(root, 'package.json')).dependencies),
    ).toEqual(['@blacklight/core']);
    // --force keeps the module of another engine.
    const forced = await addModuleFrom({
      root,
      source: 'github:me/future',
      run: pm.run,
      readGit: noGit,
      force: true,
    });
    expect(forced.configured).toEqual(['future']);
  });

  it('refuses a second package providing a module the game has', async () => {
    const root = game();
    const pm = fakePm(root, {
      'github:me/chat-a': modulePackage('chat-a', 'chat'),
      'github:me/chat-b': modulePackage('chat-b', 'chat'),
    });
    await addModuleFrom({ root, source: 'github:me/chat-a', run: pm.run, readGit: noGit });
    await expect(
      addModuleFrom({ root, source: 'github:me/chat-b', run: pm.run, readGit: noGit }),
    ).rejects.toThrow(
      /chat-a already provides the module "chat", so chat-b cannot be added too: remove it first \(`blacklight remove chat`\)/,
    );
  });

  it('installs a full package name from npm when the registry does not list it', async () => {
    const root = game();
    const pm = fakePm(root, {
      'blacklight-module-chat': modulePackage('blacklight-module-chat', 'chat'),
    });
    const lines: string[] = [];
    const notFound = async () => new Response('', { status: 404 });
    await addAnyModule({
      root,
      source: 'blacklight-module-chat',
      run: pm.run,
      readGit: noGit,
      fetch: notFound,
      log: (l) => lines.push(l),
    });
    expect(pm.runs).toEqual([['pnpm', 'add', 'blacklight-module-chat']]);
    expect(lines.join('\n')).toContain('Installing blacklight-module-chat from npm.');
    // A bare name the registry does not know is still an error with suggestions.
    await expect(
      addAnyModule({ root, source: 'chatt', run: pm.run, readGit: noGit, fetch: notFound }),
    ).rejects.toThrow(/There is no module named "chatt" in the registry/);
  });
});

describe('git sources', () => {
  it('turns git specs into clone URLs, ref and sub-folder', () => {
    expect(gitCloneTarget('github:me/chat#v1.0.0')).toEqual({
      urls: ['git@github.com:me/chat.git', 'https://github.com/me/chat.git'],
      ref: 'v1.0.0',
      path: '',
    });
    expect(gitCloneTarget('github:me/mono#main&path:/packages/chat')).toMatchObject({
      ref: 'main',
      path: 'packages/chat',
    });
    expect(gitCloneTarget('git+ssh://git@example.com/me/chat.git#semver:^1.0.0')).toEqual({
      urls: ['ssh://git@example.com/me/chat.git'],
      path: '',
    });
  });

  it('reads a repository before installing it, refuses one that is no module, lets pnpm build one', async () => {
    const repo = temp();
    writeJson(join(repo, 'packages/chat/package.json'), {
      ...modulePackage('blacklight-module-chat', 'chat'),
      scripts: { prepare: 'tsup' },
    });
    const git = (...args: string[]) =>
      spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo });
    git('init', '-q');
    git('add', '-A');
    git('commit', '-qm', 'init');
    const spec = `git+file://${repo}#path:/packages/chat`;
    expect(peekGitPackage(spec)?.name).toBe('blacklight-module-chat');
    expect(peekGitPackage(`git+file://${repo}-missing`)).toBeUndefined();

    const root = game();
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'allowBuilds:\n  esbuild: true\n');
    const pm = fakePm(root, { [spec]: modulePackage('blacklight-module-chat', 'chat') });
    await addModuleFrom({ root, source: spec, run: pm.run });
    const workspace = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
    expect(workspace).toContain(`  '${`blacklight-module-chat@${spec}`}': true`);
    expect(workspace).toContain(`  'blacklight-module-chat@git+file://${repo}': true`);
    expect(workspace).toContain('  esbuild: true');
    expect(allowGitBuild(root, 'blacklight-module-chat', spec)).toBe(false);
    await removeModule({ root, name: 'chat', run: pm.run });
    expect(readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8')).toBe(
      'allowBuilds:\n  esbuild: true\n',
    );

    const notModule = { name: 'left-pad', version: '1.0.0' };
    await expect(
      addModuleFrom({ root, source: 'github:me/left-pad', run: pm.run, readGit: () => notModule }),
    ).rejects.toThrow(/left-pad is not a Blacklight module/);
    expect(pm.runs.filter(([, , target]) => target === 'github:me/left-pad')).toEqual([]);
  });
});

describe('blacklight remove', () => {
  it('takes the module out of game.config.ts and uninstalls its package', async () => {
    const root = game();
    const pm = fakePm(root, { 'github:me/chat': modulePackage('my-chat', 'chat') });
    await addModuleFrom({ root, source: 'github:me/chat', run: pm.run, readGit: noGit });
    const result = await removeModule({ root, name: 'chat', run: pm.run });
    expect(result.command).toEqual(['pnpm', 'remove', 'my-chat']);
    expect(readFileSync(join(root, 'game.config.ts'), 'utf8')).toContain('modules: {}');
    expect(existsSync(join(root, 'node_modules/my-chat'))).toBe(false);
    await expect(removeModule({ root, name: 'chat', run: pm.run })).rejects.toThrow(
      /This game has no module "chat"/,
    );
  });
});

describe('blacklight create-module', () => {
  it('writes a module package the registry accepts, pinned to the engine release', () => {
    const dir = createModule({
      name: 'high-scores',
      dir: join(temp(), 'hs'),
      engineVersion: '1.4.0',
    });
    const pkg = readJson<PackageJson & { devDependencies: Record<string, string> }>(
      join(dir, 'package.json'),
    );
    expect(validatePackage(pkg)).toEqual([]);
    expect(pkg.name).toBe('blacklight-module-high-scores');
    expect(pkg.blacklight).toMatchObject({
      module: 'high-scores',
      icon: 'icon.svg',
      engine: '>=1.4.0 <2.0.0',
    });
    expect(pkg.devDependencies['@blacklight/core']).toBe(
      'https://github.com/beedywool/blacklight-engine/releases/download/v1.4.0/blacklight-core-1.4.0.tgz',
    );
    const source = readFileSync(join(dir, 'src/index.ts'), 'utf8');
    expect(source).toContain("export const highScores = defineModule({\n  name: 'high-scores',");
    expect(source).toContain("game.modules['high-scores']");
    for (const file of [
      'test/index.spec.ts',
      'tsconfig.json',
      'tsup.config.ts',
      'README.md',
      '.gitignore',
      'icon.svg',
    ]) {
      expect(existsSync(join(dir, file))).toBe(true);
    }
    expect(() => createModule({ name: 'high-scores', dir })).toThrow(/is not empty/);
    expect(() => createModule({ name: 'Bad_Name', dir: join(temp(), 'b') })).toThrow(
      /"Bad_Name" is not a module name/,
    );
  });

  it('links a checkout, and pins the tools of the engine', () => {
    const files = moduleFiles({ name: 'chat', link: '/work/engine' });
    expect(JSON.parse(files['package.json']!).devDependencies['@blacklight/core']).toBe(
      `link:${join(resolve('/work/engine'), 'packages', 'core').replaceAll('\\', '/')}`,
    );
    const root = readJson<{ devDependencies: Record<string, string> }>(
      join(__dirname, '../../../package.json'),
    );
    const http = readJson<{ devDependencies: Record<string, string> }>(
      join(__dirname, '../../modules/http/package.json'),
    );
    const cli = readJson<{ devDependencies: Record<string, string> }>(
      join(__dirname, '../package.json'),
    );
    expect(MODULE_TOOL_VERSIONS).toEqual({
      tsup: http.devDependencies.tsup,
      typescript: http.devDependencies.typescript,
      vitest: root.devDependencies.vitest,
      '@types/node': cli.devDependencies['@types/node'],
    });
  });
});

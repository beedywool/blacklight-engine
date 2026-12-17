#!/usr/bin/env node
// `pnpm check`: builds, checks and tests what a change can break, and nothing else.
//
//   pnpm check              what changed since it last passed, or since the last release
//   pnpm check --all        also the e2e specs that only depend on what changed (before a release)
//   pnpm check --list       says what would run
//   pnpm check --force      forgets what passed before
//   pnpm check ui docs      only the tasks whose name contains one of these words
//   pnpm check --shard 3/8  the e2e specs of one CI runner, as Playwright arguments
//
// A task has inputs: files of the repository, and the builds of the packages it uses. When the same
// inputs passed before, it is not run again. A build whose types did not change does not make the
// packages that use it build or type check again. The state is in node_modules/.cache/check.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { cpus, freemem } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { SPECS } from '../e2e/specs.mjs';

const root = resolve(import.meta.dirname, '..');
const cache = join(root, 'node_modules/.cache/check');
const shell = process.platform === 'win32';

// ——— Files ———

const git = (...args) => {
  const { status, stdout } = spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  return status === 0 ? stdout.split('\0').filter(Boolean) : undefined;
};

/** Every file git knows or would add, sorted. */
let files;
/**
 * Files that differ from the last release: scripts and tags of a release are only pushed once
 * GitHub's tests pass (CONTRIBUTING.md). All of them without a release.
 */
let changed;
function readRepository() {
  files = git('ls-files', '-coz', '--exclude-standard')
    .filter((file) => existsSync(join(root, file)))
    .sort();
  const tag = git('describe', '--tags', '--abbrev=0', '--match', 'v*')?.[0].trim();
  const since = tag && git('diff', '--name-only', '-z', tag);
  changed = since
    ? new Set([...since, ...git('ls-files', '-oz', '--exclude-standard')])
    : new Set(files);
}

const within = (file, path) => path === '' || file === path || file.startsWith(`${path}/`);
const inside = (paths) => files.filter((file) => paths.some((path) => within(file, path)));

const hashes = new Map();
function hashFile(file) {
  let hash = hashes.get(file);
  if (!hash) {
    hash = createHash('sha1')
      .update(readFileSync(join(root, file)))
      .digest('base64');
    hashes.set(file, hash);
  }
  return hash;
}

/** Built files of a package: all of them, or the types only. Read again after each build. */
const builds = new Map();
function buildHash(project, types) {
  const key = `${project.dir} ${types}`;
  if (!builds.has(key)) {
    const hash = createHash('sha1');
    for (const out of project.outputs) {
      const dir = join(root, project.dir, out);
      if (!existsSync(dir)) continue;
      for (const name of readdirSync(dir, { recursive: true }).sort()) {
        const path = join(dir, name);
        if (/\.(map|vsix)$/.test(name) || (types && !/\.d\.[mc]?ts$/.test(name))) continue;
        if (statSync(path).isFile()) hash.update(name).update(readFileSync(path));
      }
    }
    builds.set(key, hash.digest('base64'));
  }
  return builds.get(key);
}

// ——— Projects ———

/** What a build reads that no import tells. */
const ALSO_READS = {
  'packages/vscode': [
    'packages/core/schema',
    'packages/procgen/schema',
    'packages/skeletal/schema',
    'packages/modules',
  ],
  'packages/create': ['templates'],
  docs: ['scripts/api-check.mjs', 'scripts/api-entries.mjs', 'api-report.txt'],
};

function readProjects() {
  const list = new Map();
  for (const file of files) {
    if (!/^(packages|servers|templates|e2e\/fixtures|docs)(\/.+)?\/package\.json$/.test(file))
      continue;
    const dir = dirname(file);
    if (dir.startsWith('packages/create/')) continue;
    const manifest = JSON.parse(readFileSync(join(root, file), 'utf8'));
    list.set(manifest.name, {
      name: manifest.name,
      dir,
      scripts: manifest.scripts ?? {},
      needs: Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }),
      outputs: dir === 'packages/vscode' ? ['dist', 'dist-webview', 'schema'] : ['dist'],
      builds: /^(packages|servers)\//.test(dir) && !!manifest.scripts?.build,
    });
  }
  for (const project of list.values()) {
    project.needs = project.needs.filter((name) => list.has(name)).map((name) => list.get(name));
    // pnpm build orders devDependencies that go in a circle by itself; here the first wins.
    const also = ALSO_READS[project.dir] ?? [];
    project.reads = [...readsOutside(project.dir), ...also];
    // Tests import the sources of other packages; a build does not.
    project.buildReads = [...readsOutside(project.dir, true), ...also];
  }
  // Sources borrowed from another package need the types that package needs.
  for (const project of list.values()) {
    const lent = [...list.values()].filter(
      (other) => other !== project && project.reads.some((path) => within(path, other.dir)),
    );
    for (const need of lent.flatMap((other) => other.needs))
      if (need !== project && !project.needs.includes(need)) project.needs.push(need);
  }
  return [...list.values()];
}

/** Files and source folders of other projects a project imports by a relative path. */
function readsOutside(dir, forBuild) {
  const out = new Set();
  for (const file of inside([dir])) {
    if (forBuild && NOT_BUILT.test(file.slice(dir.length))) continue;
    if (!/\.(m?[jt]s|vue)$/.test(file)) continue;
    for (const [path] of readFileSync(join(root, file), 'utf8').matchAll(
      /(?:\.\.\/)+[\w@.-]+(?:\/[\w@.-]+)*/g,
    )) {
      const target = relative(root, resolve(root, dirname(file), path))
        .split(sep)
        .join('/');
      if (!target.includes('/') || within(target, dir) || target.includes('node_modules')) continue;
      // Importing one source file pulls in those it imports: the whole folder counts.
      const source = /^((?:packages|servers)\/(?:modules\/)?[\w-]+\/(?:src|test|webview))\//.exec(
        target,
      );
      const found = source?.[1] ?? files.find((f) => f === target || f.startsWith(`${target}.`));
      if (found) out.add(found);
      else if (files.some((f) => within(f, target))) out.add(target);
    }
  }
  return [...out];
}

/** A project and everything it depends on. */
function withNeeds(project, into = new Set()) {
  if (into.has(project)) return into;
  into.add(project);
  for (const need of project.needs) withNeeds(need, into);
  return into;
}

// ——— Tasks ———

/** Read by every build and every check. */
const SHARED = ['pnpm-lock.yaml', 'pnpm-workspace.yaml', '.npmrc', 'tsconfig.base.json'];
/** Files of a package its build does not read. */
const NOT_BUILT = /^\/(test\/|vitest\.|README\.md|CHANGELOG\.md)/;
/** Other machines and other versions of Node have passed nothing here. */
const MACHINE = `${process.platform} ${process.arch} ${process.version}`;

/**
 * @typedef {object} Task
 * @property {string} id
 * @property {string[]} command
 * @property {string} [cwd]
 * @property {string[]} reads Files and folders.
 * @property {{ project: object, types: boolean }[]} uses Builds.
 * @property {string[]} [near] e2e: what the spec is about; a change elsewhere is for `--all`.
 * @property {string[]} after Tasks that have to be done first.
 * @property {number} cost Share of the machine, out of `SLOTS`.
 * @property {string[]} [locks] Never at the same time as another task with one of these.
 */

/** @returns {Task[]} */
function makeTasks(projects) {
  const tasks = [];
  const byDir = new Map(projects.map((p) => [p.dir, p]));
  const buildOf = (list) => list.filter((p) => p.builds).map((p) => `build ${p.dir}`);
  const cli = byDir.get('packages/cli');
  const seen = new Set();
  const addBuild = (project, path = []) => {
    if (seen.has(project) || path.includes(project)) return;
    for (const need of project.needs) addBuild(need, [...path, project]);
    seen.add(project);
    if (!project.builds) return;
    const needs = [...withNeeds(project)].filter((p) => p !== project && seen.has(p) && p.builds);
    tasks.push({
      id: `build ${project.dir}`,
      command: ['pnpm', 'run', 'build'],
      cwd: project.dir,
      project,
      reads: [...SHARED, project.dir, ...project.buildReads],
      ignores: NOT_BUILT,
      uses: needs.map((p) => ({ project: p, types: true })),
      after: buildOf(needs),
      cost: 2,
    });
  };
  for (const project of projects) addBuild(project);

  for (const project of projects) {
    const needs = [...withNeeds(project)].filter((p) => p !== project && p.builds);
    if (project.scripts.typecheck) {
      // `blacklight types` writes the types of a game with the CLI's build.
      const game = project.scripts.typecheck.includes('blacklight types');
      tasks.push({
        id: `types ${project.dir}`,
        command: ['pnpm', 'run', 'typecheck'],
        cwd: project.dir,
        reads: [...SHARED, project.dir, ...project.reads],
        uses: needs.map((p) => ({ project: p, types: !(game && p === cli) })),
        after: buildOf(needs),
        cost: 1.5,
        locks: [project.dir],
      });
    }
    for (const config of ['vitest.config.ts', 'vitest.browser.config.ts']) {
      const file = join(root, project.dir, config);
      if (!existsSync(file)) continue;
      const name = /name: '([^']+)'/.exec(readFileSync(file, 'utf8'))[1];
      // The CLI's and the scaffolder's tests run their own builds.
      const uses = [...withNeeds(project)].filter((p) => p.builds);
      tasks.push({
        id: `unit ${name}`,
        command: ['pnpm', 'exec', 'vitest', 'run', '--project', name],
        reads: [...SHARED, 'vitest.config.ts', project.dir, ...project.reads],
        uses: uses.map((p) => ({ project: p, types: false })),
        after: buildOf(uses),
        // Frame timings are measured there.
        cost: name.endsWith('-browser') ? SLOTS / 2 : 2,
      });
    }
  }

  const published = projects.filter((p) => p.builds);
  tasks.push(
    {
      id: 'unit scripts',
      command: ['pnpm', 'exec', 'vitest', 'run', '--project', 'scripts'],
      reads: [...SHARED, 'scripts', 'e2e/specs.mjs', '.github', 'docs/guide', 'docs/public'],
      uses: [],
      after: [],
      cost: 1,
    },
    {
      id: 'lint',
      command: ['pnpm', 'exec', 'eslint', '.', '--cache', '--cache-strategy', 'content'].concat(
        '--cache-location',
        'node_modules/.cache/check/eslint',
      ),
      reads: [''],
      uses: [],
      after: ['build packages/eslint-plugin'],
      cost: 2,
    },
    {
      id: 'format',
      command: ['pnpm', 'exec', 'prettier', '--check', '.', '--cache', '--log-level', 'warn'],
      reads: [''],
      uses: [],
      after: [],
      cost: 1,
    },
    {
      id: 'api',
      command: ['node', 'scripts/api-check.mjs'],
      reads: ['scripts/api-check.mjs', 'scripts/api-entries.mjs', 'api-report.txt'],
      uses: published.map((project) => ({ project, types: true })),
      after: buildOf(published),
      cost: 2,
    },
    {
      id: 'hub rust',
      command: ['pnpm', '--filter', 'blacklight-hub', 'test:rust'],
      reads: ['packages/hub/src-tauri'],
      uses: [],
      after: [],
      cost: 4,
      missing: () => !has('cargo') && 'cargo is not installed',
    },
    {
      id: 'vscode integration',
      command: ['pnpm', '--filter', 'blacklight-vscode', 'test:integration'],
      reads: ['packages/vscode'],
      uses: [byDir.get('packages/vscode')].map((project) => ({ project, types: false })),
      after: ['build packages/vscode'],
      cost: 3,
      display: true,
    },
  );

  const docs = byDir.get('docs');
  const docsUse = [...withNeeds(docs)].filter((p) => p.builds);
  tasks.push({
    id: 'docs build',
    command: ['pnpm', 'run', 'build'],
    cwd: 'docs',
    reads: [...SHARED, 'docs', ...docs.reads],
    uses: docsUse.map((project) => ({ project, types: false })),
    after: [...buildOf(docsUse), 'api'],
    near: ['docs', 'scripts/api-entries.mjs'],
    cost: 4,
    output: 'docs/.vitepress/dist/index.html',
  });

  for (const [name, spec] of Object.entries(SPECS)) {
    const isDocs = name.startsWith('docs');
    const played = projects.filter((p) =>
      spec.uses.some((path) => within(p.dir, path) || within(path, p.dir)),
    );
    const all = new Set(played.flatMap((p) => [...withNeeds(p)]));
    for (const dir of ['packages/cli', 'packages/create'])
      for (const p of withNeeds(byDir.get(dir))) all.add(p);
    for (const p of projects)
      if (p.builds && spec.covers.some((c) => within(c, p.dir) || within(p.dir, c))) all.add(p);
    const uses = [...all].filter((p) => p.builds);
    const own = [`e2e/${name}`, ...localImports(`e2e/${name}`), ...shots(name)];
    tasks.push({
      id: `e2e ${name.replace('.spec.ts', '')}`,
      command: [
        'pnpm',
        'exec',
        'playwright',
        'test',
        '--project',
        'chromium',
        '--reporter=list',
        ...['--workers', String(spec.workers ?? 1)],
        ...['--output', `test-results/${name.replace('.spec.ts', '')}`],
        `e2e/${name}`,
      ],
      env: isDocs ? { BLACKLIGHT_DOCS_BUILT: '1' } : {},
      reads: [...own, 'pnpm-lock.yaml', 'playwright.config.ts', ...spec.uses],
      near: [...own, ...spec.uses, ...spec.covers],
      uses: uses.map((project) => ({ project, types: false })),
      after: [...buildOf(uses), ...(isDocs ? ['docs build'] : [])],
      // Timings and screenshots of heavy 3D need the machine for themselves.
      cost: spec.exclusive ? SLOTS : 3 * (spec.workers ?? (spec.pages ?? 1) / 2),
      seconds: spec.seconds,
      display: spec.display,
      locks: isDocs ? [] : spec.uses,
    });
  }
  return tasks;
}

/** Files of e2e/ a spec imports. */
function localImports(file) {
  return [...readFileSync(join(root, file), 'utf8').matchAll(/from '\.\/([\w./-]+)'/g)]
    .map((match) => files.find((f) => f.startsWith(`e2e/${match[1]}.`) || f === `e2e/${match[1]}`))
    .filter(Boolean);
}
const shots = (name) => [`e2e/__screenshots__/${name}`];

const has = (command) =>
  spawnSync(shell ? 'where' : 'which', [command], { stdio: 'ignore' }).status === 0;

/**
 * What runs a program that opens a window on a screen nobody sees: `BLACKLIGHT_HIDDEN_DISPLAY`
 * (a command put before the program's), else Xvfb. A check never opens a window on the desktop.
 */
function hiddenDisplay() {
  const given = process.env.BLACKLIGHT_HIDDEN_DISPLAY?.split(' ');
  if (given) return given;
  if (process.platform !== 'linux') return [];
  return has('xvfb-run') ? ['xvfb-run', '-a'] : undefined;
}

// ——— What has to run ———

/** Passes remembered for each task, besides the last one. */
const KEPT = 12;
const stateFile = join(cache, 'passed.json');
const readState = () => {
  try {
    return JSON.parse(readFileSync(stateFile, 'utf8'));
  } catch {
    return {};
  }
};

const ignored = (task, file) => task.ignores?.test(file.slice(task.cwd?.length ?? 0));
const filesOf = (task, paths) => inside(paths).filter((file) => !ignored(task, file));
/** Files under `paths` that differ from the last release, those that were deleted included. */
const changesOf = (task, paths) =>
  [...changed].filter((file) => paths.some((path) => within(file, path)) && !ignored(task, file));

/** Hash of everything a task reads, and of what it is about. */
function keys(task) {
  const full = createHash('sha1').update(MACHINE).update(task.command.join(' '));
  for (const file of filesOf(task, task.reads)) full.update(file).update(hashFile(file));
  for (const { project, types } of task.uses)
    full.update(project.dir).update(buildHash(project, types));
  const near = createHash('sha1');
  if (task.near)
    for (const file of filesOf(task, task.near)) near.update(file).update(hashFile(file));
  return { full: full.digest('base64'), near: task.near ? near.digest('base64') : undefined };
}

/** Why a task runs, or why it does not. */
function verdict(task, passed, options) {
  const key = keys(task);
  const before = passed[task.id];
  const outputs = task.project?.outputs.slice(0, 1).map((out) => join(task.project.dir, out));
  const missing = [...(outputs ?? []), ...(task.output ? [task.output] : [])].some(
    (path) => !existsSync(join(root, path)),
  );
  if (missing && (!task.output || options.needed?.has(task.id))) return { key, run: 'not built' };
  // A build that failed, or was made by hand from other sources, left other files there.
  if (task.project && before && before.built !== buildHash(task.project, false))
    return { key, run: 'built from something else' };
  if (!options.force) {
    if (before?.full === key.full) return { key };
    // Undone, or switched back to another branch: it passed then.
    if (!task.project && !task.output && before?.older?.includes(key.full)) return { key };
    if (before) {
      if (!task.near || before.near !== key.near) return { key, run: 'changed' };
      return options.all ? { key, run: 'depends on a change' } : { key, later: true };
    }
    if (task.near && !options.all && passed[`${task.id} (some)`]?.full === key.near)
      return { key, later: true };
    // Never run here: the last release passed on GitHub, so what it has is good.
    const touched = (paths) => changesOf(task, paths).length > 0;
    if (touched(task.near ?? task.reads)) return { key, run: 'changed since the release' };
    const through = task.uses.some(
      ({ project }) =>
        changesOf({ ignores: NOT_BUILT, cwd: project.dir }, [project.dir]).length > 0,
    );
    if (through || touched(task.reads)) {
      if (!task.near || options.all) return { key, run: 'depends on a change' };
      return { key, later: true };
    }
    return { key };
  }
  return task.near && !options.all ? { key, later: true } : { key, run: 'forced' };
}

/** Ids of the live examples a change is about, when it is about nothing else of the docs. */
function examplesOnly(task, passed, options) {
  if (task.id !== 'e2e docs-examples' || options.all || options.force || passed[task.id])
    return undefined;
  const touched = changesOf(task, task.near).filter((file) => existsSync(join(root, file)));
  const ids = new Set();
  for (const file of touched) {
    const example = /^docs\/examples\/([\w-]+\/[\w-]+(?:\/\d+-[\w-]+)?)/.exec(file)?.[1];
    if (example && !example.startsWith('assets/')) ids.add(example.replace(/\.solution$/, ''));
    else if (!/^docs\/(guide|tutorials)\//.test(file)) return undefined;
    for (const [, id] of file.endsWith('.md')
      ? readFileSync(join(root, file), 'utf8').matchAll(
          /<(?:LiveExample|BlExercise)\s[^>]*src="([^"]+)"/g,
        )
      : [])
      ids.add(id);
  }
  return ids.size > 0 ? [...ids] : undefined;
}

// ——— Running ———

const SLOTS = Math.max(4, cpus().length);
/** Below this, nothing more starts next to what runs: a machine that swaps is slower than waiting. */
const FREE_MB = 1500;
/** What a task takes once it is going, and how long until that shows in the free memory. */
const TASK_MB = 500;
const RAMP_MS = 5_000;
/** Memory a program can still get: Linux calls what it uses for its file cache "used". */
function freeMb() {
  try {
    const kb = /MemAvailable:\s+(\d+)/.exec(readFileSync('/proc/meminfo', 'utf8'));
    return Number(kb[1]) / 1024;
  } catch {
    return freemem() / 1e6;
  }
}

const color = (code, text) => (process.stdout.isTTY ? `\x1b[${code}m${text}\x1b[0m` : text);
const seconds = (ms) =>
  ms < 60_000 ? `${(ms / 1000).toFixed(0)} s` : `${(ms / 60_000).toFixed(1)} min`;

function start(task, env) {
  const log = join(cache, `${task.id.replace(/[^\w-]+/g, '-')}.log`);
  const [command, ...args] = [...(task.display ? hiddenDisplay() : []), ...task.command];
  return new Promise((done) => {
    const child = spawn(command, args, {
      cwd: join(root, task.cwd ?? '.'),
      env: { ...process.env, ...task.env, ...env, FORCE_COLOR: '0' },
      shell,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const chunks = [];
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => chunks.push(chunk));
    child.on('error', (error) => chunks.push(Buffer.from(String(error))));
    child.on('close', (code) => {
      const output = Buffer.concat(chunks).toString();
      writeFileSync(log, output);
      done({ ok: code === 0, output, log });
    });
  });
}

/** For the order of tasks: what others wait for comes first. */
const length = (task) => (task.project || task.output ? Infinity : (task.seconds ?? 10));

async function main(args) {
  const options = {
    all: args.includes('--all'),
    force: args.includes('--force'),
    list: args.includes('--list'),
  };
  const unknown = args.find(
    (a) => a.startsWith('--') && !['--all', '--force', '--list'].includes(a),
  );
  if (unknown) throw new Error(`There is no option ${unknown}: use --all, --list or --force.`);
  const words = args.filter((a) => !a.startsWith('--'));
  mkdirSync(cache, { recursive: true });
  readRepository();
  const tasks = makeTasks(readProjects());
  const passed = readState();
  const wanted = (task) => words.length === 0 || words.some((word) => task.id.includes(word));
  // What is asked for needs its builds, whatever their name.
  const needed = new Set();
  const need = (id) => {
    if (needed.has(id)) return;
    needed.add(id);
    tasks.find((t) => t.id === id)?.after.forEach(need);
  };
  tasks.filter(wanted).forEach((t) => words.length > 0 && need(t.id));
  const chosen = tasks.filter((t) => words.length === 0 || needed.has(t.id));

  // Builds before all, then the longest first: one left for the end would run alone while the cores wait.
  const byLength = [...chosen].sort((a, b) =>
    length(a) === length(b) ? 0 : length(b) - length(a),
  );
  const state = new Map(chosen.map((t) => [t.id, 'waiting']));
  const running = new Map();
  const later = [];
  const failed = [];
  const skipped = [];
  let ran = 0;
  let same = 0;
  const began = Date.now();
  const display = hiddenDisplay();

  const save = () => writeFileSync(stateFile, JSON.stringify(passed));
  const finish = (task, result) => {
    state.set(task.id, result);
    if (task.project)
      for (const types of [true, false]) builds.delete(`${task.project.dir} ${types}`);
  };
  /** Starts what can start; `true` when something moved. */
  const next = () => {
    let moved = false;
    const free = () => SLOTS - [...running.values()].reduce((sum, t) => sum + t.task.cost, 0);
    for (const task of byLength) {
      if (state.get(task.id) !== 'waiting') continue;
      const needs = task.after.map((id) => state.get(id)).filter(Boolean);
      if (needs.some((s) => s === 'waiting' || s === 'running')) continue;
      if (needs.some((s) => s === 'failed' || s === 'blocked')) {
        state.set(task.id, 'blocked');
        skipped.push(`${task.id}: what it needs failed`);
        moved = true;
        continue;
      }
      const docsNeeded = chosen.some(
        (t) => t.after.includes(task.id) && t.near && state.get(t.id) === 'waiting',
      );
      const {
        key,
        run,
        later: postponed,
      } = verdict(task, passed, {
        ...options,
        all: options.all || (words.length > 0 && wanted(task)),
        needed: docsNeeded ? new Set([task.id]) : undefined,
      });
      if (!run) {
        finish(task, 'same');
        if (postponed) later.push(task);
        else same++;
        moved = true;
        continue;
      }
      const impossible =
        (task.display && !display && 'needs a hidden display: install xvfb') || task.missing?.();
      if (impossible) {
        finish(task, 'skipped');
        skipped.push(`${task.id}: ${impossible}`);
        moved = true;
        continue;
      }
      if (options.list) {
        console.log(`  ${task.id.padEnd(34)} ${run}`);
        finish(task, 'same');
        ran++;
        moved = true;
        continue;
      }
      if (running.size > 0) {
        const starting = [...running.values()].filter((t) => Date.now() - t.at < RAMP_MS).length;
        if (task.cost > free() || freeMb() - starting * TASK_MB < FREE_MB) continue;
        const held = new Set([...running.values()].flatMap((t) => t.task.locks ?? []));
        if (task.locks?.some((a) => [...held].some((b) => within(a, b) || within(b, a)))) continue;
      }
      const before = passed[task.id];
      const only = examplesOnly(task, passed, options);
      const at = Date.now();
      state.set(task.id, 'running');
      ran++;
      // Whatever happens next, the files there are not those of the last pass any more.
      if (task.project || task.output) {
        delete passed[task.id];
        save();
      }
      const promise = start(task, only && { BLACKLIGHT_EXAMPLES: only.join(' ') }).then(
        ({ ok, output, log }) => {
          running.delete(task.id);
          finish(task, ok ? 'passed' : 'failed');
          const took = seconds(Date.now() - at);
          console.log(`${ok ? color(32, '✓') : color(31, '✗')} ${task.id.padEnd(34)} ${took}`);
          if (ok) {
            // A build writes files others read: the key is the one of what was read.
            key.older = [before?.full, ...(before?.older ?? [])].filter(Boolean).slice(0, KEPT);
            if (task.project) key.built = buildHash(task.project, false);
            // Some of the examples passed: the others have not been looked at.
            if (!only) passed[task.id] = key;
            else if (only.length > 0) passed[`${task.id} (some)`] = { full: key.near };
            save();
          } else {
            failed.push(task.id);
            console.log(output.trimEnd().split('\n').slice(-40).join('\n'));
            console.log(color(2, `The whole output: ${relative(process.cwd(), log)}`));
          }
        },
      );
      running.set(task.id, { task, promise, at });
      moved = true;
    }
    return moved;
  };
  for (;;) {
    while (next());
    if (running.size === 0) break;
    await Promise.race([
      ...running.values().map((r) => r.promise),
      // Memory frees up and started tasks settle without one ending.
      new Promise((wait) => setTimeout(wait, 3_000)),
    ]);
  }

  console.log(
    `\n${options.list ? 'To run' : 'Ran'}: ${ran}. Same as before: ${same}. ${seconds(Date.now() - began)}.`,
  );
  if (later.length > 0)
    console.log(
      `Left for \`pnpm check --all\` and GitHub, as they only depend on the change: ${later.map((t) => t.id.replace('e2e ', '')).join(', ')}.`,
    );
  for (const line of skipped) console.log(`Not run: ${line}.`);
  if (failed.length > 0) {
    console.log(color(31, `Failed: ${failed.join(', ')}.`));
    process.exitCode = 1;
  }
}

/**
 * The specs of CI runner `index` of `count`: the longest first, each to the runner with the least
 * to do, so that all end at about the same time.
 */
export function shard(index, count, specs = SPECS) {
  const runners = Array.from({ length: count }, () => ({ total: 0, names: [] }));
  // CI gives each spec one worker.
  const list = Object.entries(specs).map(([name, s]) => [name, s.seconds * (s.workers ?? 1)]);
  for (const [name, time] of list.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
    const runner = runners.reduce((least, r) => (r.total < least.total ? r : least));
    runner.total += time;
    runner.names.push(`e2e/${name}`);
  }
  return runners[index - 1].names;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const args = process.argv.slice(2);
  const [, index, count] = /^--shard (\d+)\/(\d+)$/.exec(args.join(' ')) ?? [];
  if (count) console.log(shard(Number(index), Number(count)).join(' '));
  else await main(args);
}

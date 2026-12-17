// Integration tests of the VS Code extension (TL-03), run inside VS Code by
// scripts/integration.mjs against a copy of e2e/fixtures/tooling. One test per feature of TL-03.
import { spawn } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { AnimationController } from '../../src/editors/animation';
import { layersOf } from '../../src/core/tilemap';
import type { SceneEditorController } from '../../src/editors/scene';
import type { SlicerController } from '../../src/editors/slicer';
import type { ParticlesEditorController } from '../../src/editors/particles';
import type { TilemapEditorController } from '../../src/editors/tilemap';
import type { SequenceController } from '../../src/editors/sequence';
import type { TimelineController } from '../../src/editors/timeline';
import type { LiveNode } from '../../src/live';
import type { TranslationsController } from '../../src/localization';
import type { PluginNode } from '../../src/modules-view';
import type { ProfilerController } from '../../src/profiler';
import type { AssetsController, ConfigController, UiPreviewController } from '../../src/panels';
import {
  api,
  assert,
  closeAll,
  devServer,
  equal,
  fakeGame,
  file,
  read,
  stopDevServer,
  waitFor,
  workspace,
} from './helpers';
import { comparablePath } from './paths';

const tests: [string, () => Promise<void>][] = [];
const test = (name: string, body: () => Promise<void>) => tests.push([name, body]);

let probe = 0;

/** Completion labels at `|` in a new file (a new name each time: open documents keep their text). */
async function completions(path: string, content: string, marker = '|'): Promise<string[]> {
  path = path.replace(/(\.[a-z]+)?\.ts$/, (ext) => `-${++probe}${ext}`);
  const offset = content.indexOf(marker);
  writeFileSync(file(path), content.replace(marker, ''));
  const document = await vscode.workspace.openTextDocument(file(path));
  const list = await vscode.commands.executeCommand<vscode.CompletionList>(
    'vscode.executeCompletionItemProvider',
    document.uri,
    document.positionAt(offset),
  );
  // A scene file not named after its folder stops the game of the tests that run one.
  rmSync(file(path));
  return list.items.map((item) => (typeof item.label === 'string' ? item.label : item.label.label));
}

test('New Scene and New Object create files from the conventions', async () => {
  const scene = await vscode.commands.executeCommand<string[]>('blacklight.newScene', 'Boss Fight');
  equal(
    scene,
    ['scenes/boss-fight/boss-fight.scene.ts', 'scenes/boss-fight/assets/.gitkeep'],
    'scene files',
  );
  assert(
    read('scenes/boss-fight/boss-fight.scene.ts').includes(
      'export default class BossFight extends Scene',
    ),
    'scene class',
  );
  const object = await vscode.commands.executeCommand<string[]>('blacklight.newObject', {
    name: 'bigEnemy',
    kind: 'animated',
  });
  equal(
    object,
    ['objects/big-enemy/big-enemy.object.ts', 'objects/big-enemy/big-enemy.anim.json'],
    'object files',
  );
  assert(
    read('objects/big-enemy/big-enemy.object.ts').includes(
      "import anims from './big-enemy.anim.json'",
    ),
    'object imports its animations',
  );
  const local = await vscode.commands.executeCommand<string[]>('blacklight.newObject', {
    name: 'shadow',
    kind: 'shape',
    scene: 'boss-fight',
  });
  equal(local, ['scenes/boss-fight/objects/shadow/shadow.object.ts'], 'scene-local object');
  let failed = '';
  await vscode.commands
    .executeCommand('blacklight.newScene', 'boss-fight')
    .then(undefined, (e: Error) => (failed = e.message));
  assert(/already exists/.test(failed), `duplicate scene refused: ${failed}`);
  await closeAll();
  // It has no sprite sheet yet, which stops the game: the previews of the later tests run it.
  rmSync(file('objects/big-enemy'), { recursive: true });
});

test('Snippets are contributed for TypeScript', async () => {
  const extension = vscode.extensions.getExtension('blacklight.blacklight-vscode')!;
  const snippets = JSON.parse(
    readFileSync(
      join(extension.extensionPath, 'snippets', 'blacklight.code-snippets'),
      'utf8',
    ).replace(/,(\s*[\]}])/g, '$1'),
  ) as Record<string, { prefix: string }>;
  const prefixes = Object.values(snippets).map((s) => s.prefix);
  for (const prefix of ['bl-scene', 'bl-object', 'bl-spawn', 'bl-pressed'])
    assert(prefixes.includes(prefix), `snippet ${prefix}`);
  // VS Code loads contributed snippets lazily: the first completion may come before them.
  await waitFor(
    async () => (await completions('scenes/arena/probe-snippet.ts', 'bl-sc|')).includes('bl-scene'),
    'bl-scene offered in completion',
  );
});

test('Completion: static props, animation names, input actions, asset paths, scenes', async () => {
  const object = `import { Sprite } from '@blacklight/core';\nexport default class Probe extends Sprite {\n  static |\n}\n`;
  const statics = await completions('objects/hero/probe.object.ts', object);
  for (const name of ['animations', 'behaviors', 'hitbox', 'collision'])
    assert(statics.includes(name), `static ${name} (got ${statics.join(', ')})`);
  const body = (line: string) =>
    `import { Sprite } from '@blacklight/core';\nexport default class Probe extends Sprite {\n  override update() {\n    ${line}\n  }\n}\n`;
  const animations = await completions('objects/hero/probe.object.ts', body("this.play('|');"));
  assert(
    animations.includes('idle') && animations.includes('run'),
    `animation names (got ${animations.join(', ')})`,
  );
  const actions = await completions(
    'objects/hero/probe.object.ts',
    body("this.input.pressed('|');"),
  );
  assert(
    actions.includes('fire') && actions.includes('confirm'),
    `input actions (got ${actions.join(', ')})`,
  );
  const scene = `import { Scene } from '@blacklight/core';\nexport default class Arena2 extends Scene {\n  static override assets = ['|'];\n  create() { this.goto('arena'); }\n}\n`;
  const assets = await completions('scenes/arena/probe.scene.ts', scene);
  assert(
    assets.includes('@assets/arena-bg.png') && assets.includes('@objects/hero/hero@16x16.png'),
    `asset paths (got ${assets.join(', ')})`,
  );
  const scenes = await completions(
    'scenes/arena/probe.scene.ts',
    scene.replace("['|']", "['']").replace("goto('arena')", "goto('|')"),
  );
  assert(scenes.includes('arena'), `scene names (got ${scenes.join(', ')})`);
  await closeAll();
});

test('Animation editor: live preview and edits of the .anim.json', async () => {
  const { controllers } = await api();
  const uri = vscode.Uri.file(file('objects/hero/hero.anim.json'));
  await vscode.commands.executeCommand('blacklight.openAnimationEditor', uri);
  const editor = await waitFor(
    () => controllers.latest<AnimationController>('animation'),
    'animation editor',
  );
  let state = editor.state();
  equal(
    state.preview.animations.map((a) => [a.name, a.frames.length, a.durations[0]]),
    [
      ['idle', 2, 500],
      ['run', 2, 125],
    ],
    'resolved animations',
  );
  equal(
    state.preview.animations[1]!.frames[0],
    { x: 32, y: 0, width: 16, height: 16 },
    'grid frame of run',
  );
  assert(
    state.imageUrl?.includes('hero%4016x16.png') || state.imageUrl?.includes('hero@16x16.png'),
    `sheet URL ${state.imageUrl}`,
  );
  await editor.receive({ type: 'set', animation: 'run', key: 'fps', value: 12 });
  assert(
    editor.document.getText().includes('"run": { "frames": [2, 3], "fps": 12'),
    `fps written: ${editor.document.getText()}`,
  );
  // Edited as text: the preview follows.
  const edit = new vscode.WorkspaceEdit();
  edit.replace(
    uri,
    new vscode.Range(0, 0, editor.document.lineCount, 0),
    editor.document.getText().replace('"frames": [0, 1]', '"frames": [0, 1, 2]'),
  );
  await vscode.workspace.applyEdit(edit);
  state = editor.state();
  equal(state.preview.animations[0]!.frames.length, 3, 'preview follows text edits');
  await editor.receive({ type: 'add', name: 'jump' });
  await editor.receive({ type: 'rename', from: 'jump', to: 'leap' });
  assert(
    Object.keys(
      (JSON.parse(editor.document.getText()) as { animations: object }).animations,
    ).includes('leap'),
    'add + rename',
  );
  await editor.receive({ type: 'remove', name: 'leap' });
  await editor.document.save();
  await closeAll();
});

test('JSON Schemas validate .anim.json, .layout.json and .timeline.json', async () => {
  writeFileSync(
    file('objects/hero/broken.anim.json'),
    JSON.stringify({ animations: { run: { fps: -1 } }, nope: 1 }, null, 2),
  );
  writeFileSync(
    file('scenes/arena/broken.layout.json'),
    JSON.stringify({ objects: [{ type: 'Coin' }] }, null, 2),
  );
  for (const path of ['objects/hero/broken.anim.json', 'scenes/arena/broken.layout.json']) {
    const document = await vscode.workspace.openTextDocument(file(path));
    await vscode.window.showTextDocument(document);
    const diagnostics = await waitFor(
      () => {
        const list = vscode.languages.getDiagnostics(document.uri);
        return list.length > 0 ? list : undefined;
      },
      `schema diagnostics of ${path}`,
      30_000,
    );
    assert(diagnostics.length >= 1, `${path} has schema errors`);
  }
  await closeAll();
});

test('Sprite-sheet slicer: grid, frames, animations, save', async () => {
  const { controllers } = await api();
  mkdirSync(file('objects/slime'), { recursive: true });
  copyFileSync(file('objects/hero/hero@16x16.png'), file('objects/slime/slime.png'));
  writeFileSync(
    file('objects/slime/slime.object.ts'),
    "import { Sprite } from '@blacklight/core';\nexport default class Slime extends Sprite {}\n",
  );
  await vscode.commands.executeCommand(
    'blacklight.sliceSheet',
    vscode.Uri.file(file('objects/slime/slime.png')),
  );
  const slicer = await waitFor(() => controllers.latest<SlicerController>('slicer'), 'slicer');
  let state = slicer.state();
  equal(
    [state.width, state.height, state.slice.frames.length, state.gridName],
    [64, 16, 4, 'slime@16x16.png'],
    'guessed grid',
  );
  await slicer.receive({ type: 'grid', width: 32, height: 16, spacing: 0 });
  equal(slicer.state().slice.frames.length, 2, 'regrid');
  await slicer.receive({ type: 'grid', width: 16, height: 16, spacing: 0 });
  const result = (await slicer.receive({
    type: 'save',
    animations: { idle: [0, 1], walk: [0, 1, 2, 3] },
    fps: 8,
    rename: true,
    overwrite: true,
  })) as { image: string; animFile: string };
  equal(result, { image: 'slime@16x16.png', animFile: 'slime.anim.json' }, 'save result');
  assert(
    existsSync(file('objects/slime/slime@16x16.png')) &&
      !existsSync(file('objects/slime/slime.png')),
    'image renamed after its grid',
  );
  const anim = JSON.parse(read('objects/slime/slime.anim.json')) as {
    source: string;
    animations: Record<string, { frames: unknown }>;
  };
  equal(anim.source, './slime@16x16.png', 'anim source');
  equal(anim.animations.walk!.frames, { from: 0, to: 3 }, 'range of consecutive frames');
  state = slicer.state();
  equal(state.animFile, 'objects/slime/slime.anim.json', 'slicer sees the anim file');
  await closeAll();
});

test('Visual scene editor: palette, placement saved as JSON, load() added to the scene', async () => {
  const { controllers } = await api();
  await vscode.commands.executeCommand('blacklight.openSceneEditor', 'arena');
  const editor = await waitFor(
    () => controllers.latest<SceneEditorController>('scene'),
    'scene editor',
  );
  const state = editor.state();
  equal(state.layout?.objects.length, 3, 'layout objects');
  equal(state.resolution, { width: 320, height: 180 }, 'resolution from game.config.ts');
  const hero = state.palette.find((p) => p.name === 'Hero');
  equal(
    hero?.frame,
    { x: 0, y: 0, width: 16, height: 16 },
    'hero thumbnail is its first idle frame',
  );
  assert(
    state.palette.some((p) => p.name === 'Coin' && p.imageUrl),
    'coin thumbnail',
  );
  await editor.receive({
    type: 'edit',
    edit: { op: 'add', placement: { type: 'Coin', x: 250.4, y: 40 } },
  });
  await editor.receive({ type: 'edit', edit: { op: 'move', index: 0, x: 80, y: 120 } });
  await editor.receive({
    type: 'edit',
    edit: { op: 'update', index: 3, patch: { tags: ['bonus'], props: { value: 5 } } },
  });
  await editor.receive({ type: 'save' });
  const saved = read('scenes/arena/arena.layout.json');
  assert(saved.includes('{ "type": "Hero", "x": 80, "y": 120 }'), `move written: ${saved}`);
  assert(
    saved.includes(
      '{ "type": "Coin", "x": 250.4, "y": 40, "tags": ["bonus"], "props": { "value": 5 } }',
    ),
    `add written: ${saved}`,
  );
  await editor.receive({ type: 'edit', edit: { op: 'remove', index: 3 } });
  await editor.receive({ type: 'save' });
  // A gesture on several objects is one edit, so one undo step.
  const before = editor.document.getText();
  await editor.receive({
    type: 'edits',
    edits: [
      { op: 'move', index: 0, x: 10, y: 10 },
      { op: 'update', index: 1, patch: { angle: 45, scale: { x: 2, y: 1 } } },
    ],
  });
  const batch = editor.state().layout!.objects;
  equal([batch[0]!.x, batch[1]!.angle, batch[1]!.scale], [10, 45, { x: 2, y: 1 }], 'batch applied');
  await editor.receive({ type: 'undo' });
  await waitFor(() => editor.document.getText() === before, 'one undo reverts the whole gesture');
  await editor.receive({ type: 'redo' });
  await waitFor(() => editor.document.getText() !== before, 'redo');
  await editor.receive({ type: 'undo' });
  await editor.receive({ type: 'save' });
  equal(editor.state().live.status, 'missing', 'no dev server yet: objects drawn from sprites');
  // A scene without a layout gets one, and its create() loads it.
  await vscode.commands.executeCommand('blacklight.openSceneEditor', 'boss-fight');
  await waitFor(
    () => existsSync(file('scenes/boss-fight/boss-fight.layout.json')),
    'new layout file',
  );
  const source = read('scenes/boss-fight/boss-fight.scene.ts');
  assert(
    source.includes("import layout from './boss-fight.layout.json';") &&
      source.includes('this.load(layout);'),
    `scene loads its layout: ${source}`,
  );
  await closeAll();
});

test('Game configuration form edits game.config.ts in place', async () => {
  const { controllers } = await api();
  await vscode.commands.executeCommand('blacklight.openConfig');
  const form = await waitFor(() => controllers.latest<ConfigController>('config'), 'config form');
  let state = form.state();
  equal(
    [state.values.name, state.values['resolution.width'], state.values['resolution.pixelArt']],
    ['Tooling fixture', 320, true],
    'read values',
  );
  equal(state.values['input.actions'], { fire: ['KeyF', 'Pad:RT'] }, 'read actions');
  assert(state.scenes.includes('arena'), 'scenes for the entry field');
  await form.receive({ type: 'set', path: 'name', value: 'Renamed' });
  await form.receive({ type: 'set', path: 'resolution.width', value: 640 });
  await form.receive({ type: 'set', path: 'tickRate', value: 30 });
  await form.receive({ type: 'set', path: 'ui.theme', value: 'persona' });
  await form.receive({
    type: 'set',
    path: 'input.actions',
    value: { fire: ['KeyF'], dash: ['ShiftLeft', 'Pad:B'] },
  });
  await form.receive({ type: 'set', path: 'seed', value: undefined });
  const text = read('game.config.ts');
  for (const part of [
    "name: 'Renamed',",
    'width: 640, height: 180',
    'tickRate: 30,',
    "ui: { theme: 'persona' },",
    "dash: ['ShiftLeft', 'Pad:B'],",
    '// Tooling fixture',
  ])
    assert(text.includes(part), `config contains ${part}:\n${text}`);
  assert(!text.includes('seed:'), 'seed removed');
  state = form.state();
  equal(state.values.tickRate, 30, 'form reads back');
  let refused = '';
  await form
    .receive({ type: 'set', path: 'name', value: undefined })
    .catch((e: Error) => (refused = e.message));
  assert(/required/.test(refused), 'required field cannot be removed');
  await closeAll();
});

test('Asset browser: thumbnails, unused assets, weight per scene', async () => {
  const { controllers } = await api();
  await vscode.commands.executeCommand('blacklight.openAssets');
  const browser = await waitFor(
    () => controllers.latest<AssetsController>('assets'),
    'asset browser',
  );
  const state = browser.state();
  const entry = (path: string) => state.assets.find((a) => a.path === path);
  assert(entry('assets/unused.png') && !entry('assets/unused.png')!.used, 'unused.png is unused');
  assert(entry('assets/arena-bg.png')?.used, 'arena-bg.png is used (static assets)');
  assert(entry('objects/hero/hero@16x16.png')?.used, 'hero sheet is used');
  assert(state.thumbnails['assets/unused.png'], 'image thumbnail');
  const arena = state.scenes.find((s) => s.scene === 'arena')!;
  const paths = arena.files.map((f) => f.path);
  assert(
    paths.includes('assets/arena-bg.png') &&
      paths.includes('objects/hero/hero@16x16.png') &&
      !paths.includes('assets/unused.png'),
    `arena preloads ${paths.join(', ')}`,
  );
  equal(
    arena.bytes,
    arena.files.reduce((sum, f) => sum + f.bytes, 0),
    'scene weight is the sum of its files',
  );
  await closeAll();
});

test('sequence editor: edits are undo steps, the running game follows and stays', async () => {
  const { controllers } = await api();
  const created = await vscode.commands.executeCommand<string[]>('blacklight.newSequence', {
    name: 'outro',
    scene: 'arena',
  });
  equal(created, ['scenes/arena/outro.sequence.json'], 'new sequence');
  const uri = vscode.Uri.file(file('scenes/arena/intro.sequence.json'));
  await vscode.commands.executeCommand('vscode.openWith', uri, 'blacklight.sequenceEditor');
  const editor = await waitFor(() => {
    const latest = controllers.latest<SequenceController>('sequence');
    return latest?.document.uri.fsPath.endsWith('intro.sequence.json') ? latest : undefined;
  }, 'sequence editor');
  const before = editor.state();
  equal([before.scene, before.duration, before.error], ['arena', 2.5, undefined], 'state');

  const sequence = structuredClone(before.sequence!);
  sequence.duration = 4;
  await editor.receive({ type: 'edit', sequence, version: 1 });
  equal([editor.state().duration, editor.state().version], [4, 1], 'edited');
  await editor.receive({ type: 'undo' });
  await waitFor(() => editor.state().duration === 2.5, 'one undo step');
  await editor.receive({ type: 'redo' });
  await waitFor(() => editor.state().duration === 4, 'redo');
  await editor.receive({ type: 'undo' });

  const info = (time: number) => ({
    scene: 'arena',
    time,
    duration: 2.5,
    playing: false,
    problems: [],
    objects: [],
    markers: [],
    places: {},
    values: {},
  });
  const game = await fakeGame('game-sequence', {
    'sequence.open': () => info(0),
    'sequence.seek': (params) => info(Number(params.time)),
    'sequence.close': () => ({}),
  });
  await editor.receive({ type: 'where', where: 'game' });
  await waitFor(() => editor.state().ready, 'the running game has the sequence');
  await editor.receive({ type: 'seek', time: 1.25 });
  equal(editor.state().info?.time, 1.25, 'the playhead of the game');
  const opened = game.calls.find((c) => c.method === 'sequence.open');
  equal(opened?.params.scene, 'arena', 'opened in its scene');
  game.close();
});

test('UI timeline editor: rows, edits, play in the running game', async () => {
  const { controllers } = await api();
  const created = await vscode.commands.executeCommand<string[]>(
    'blacklight.newTimeline',
    'pause-intro',
  );
  equal(created, ['animations/pause-intro.timeline.json'], 'new timeline');
  await vscode.commands.executeCommand(
    'vscode.openWith',
    vscode.Uri.file(file('animations/menu-intro.timeline.json')),
    'blacklight.timelineEditor',
  );
  const editor = await waitFor(() => {
    const latest = controllers.latest<TimelineController>('timeline');
    return latest?.document.uri.fsPath.endsWith('menu-intro.timeline.json') ? latest : undefined;
  }, 'timeline editor');
  let state = editor.state();
  equal(
    state.rows.map((r) => [r.kind, r.start, r.duration]),
    [
      ['to', 0, 0.2],
      ['label', 0.2, 0],
      ['to', 0.2, 0.15],
      ['sound', 0.2, 0],
    ],
    'rows',
  );
  await editor.receive({
    type: 'edit',
    edit: {
      op: 'update',
      index: 0,
      step: { to: '.menu__title', keyframes: { opacity: [0, 1] }, duration: 0.5 },
    },
  });
  await editor.receive({
    type: 'edit',
    edit: { op: 'add', step: { sound: 'whoosh', at: 'buttons+0.1' } },
  });
  state = editor.state();
  equal(
    state.rows.map((r) => r.start),
    [0, 0.5, 0.5, 0.5, 0.6],
    'times follow the edit',
  );
  assert(
    editor.document.getText().includes('{ "sound": "whoosh", "at": "buttons+0.1" }'),
    'step written',
  );
  const game = await fakeGame('game-timeline', { 'ui.timeline': () => 'ok' });
  await editor.receive({ type: 'play' });
  equal(
    game.calls[0]?.params.timeline &&
      (game.calls[0].params.timeline as { steps: unknown[] }).steps.length,
    5,
    'the game received the timeline',
  );
  game.close();
  await editor.document.save();
  await closeAll();
});

test('Live UI component preview with simulated focus states', async () => {
  const { controllers } = await api();
  const info = await devServer();
  await vscode.commands.executeCommand(
    'blacklight.previewUi',
    vscode.Uri.file(file('ui/Menu.vue')),
  );
  const preview = await waitFor(
    () => controllers.latest<UiPreviewController>('ui-preview'),
    'UI preview',
  );
  const state = preview.state();
  assert(
    state.url?.includes(`:${info.port}`) &&
      state.url.includes(`blacklight-client=${preview.clientId}`) &&
      state.url.includes('blacklight-preview=ui%2FMenu.vue'),
    `frame URL ${state.url}`,
  );
  let focused = 0;
  const labels = ['Resume', 'Options', 'Quit'];
  const game = await fakeGame(preview.clientId, {
    'preview.show': ({ variant }) => ({
      previewFile: 'ui/Menu.preview.ts',
      hasPreviewFile: true,
      variant: variant ?? 'default',
      variants: ['default', 'paused'],
    }),
    'ui.focusables': () =>
      labels.map((label, index) => ({ index, label, focused: index === focused })),
    'ui.focus': ({ index }) => ((focused = Number(index)), { index }),
  });
  await waitFor(() => preview.state().ready, 'the screen to open in the frame game');
  equal(
    game.calls[0],
    { method: 'preview.show', params: { background: 'checker' } },
    'component shown alone',
  );
  equal(preview.state().variants, ['default', 'paused'], 'prop variants listed');
  equal(
    preview.state().focusables.map((f) => f.label),
    labels,
    'focus states listed',
  );
  await preview.receive({ type: 'focus', index: 2 });
  equal(
    preview.state().focusables.map((f) => f.focused),
    [false, false, true],
    'Quit focused',
  );
  await preview.receive({ type: 'variant', variant: 'paused' });
  equal(preview.state().variant, 'paused', 'variant switched');
  game.close();
  await closeAll();
});

test('Scene preview: one scene in a frame, back by itself after a dev server restart', async () => {
  const { controllers } = await api();
  const info = await devServer();
  await vscode.commands.executeCommand('blacklight.previewScene', 'arena');
  const preview = await waitFor(() => {
    const latest = controllers.latest<UiPreviewController>('ui-preview');
    return latest?.sceneName === 'arena' ? latest : undefined;
  }, 'scene preview');
  const url = preview.state().url ?? '';
  assert(
    url.includes(`:${info.port}`) &&
      url.includes(`blacklight-client=${preview.clientId}`) &&
      url.includes('blacklight-preview-scene=arena') &&
      !url.includes('blacklight-preview='),
    `frame URL ${url}`,
  );
  const handlers = { 'ui.focusables': () => [{ index: 0, label: 'Start', focused: true }] };
  let game = await fakeGame(preview.clientId, handlers);
  await waitFor(() => preview.state().ready, 'the scene to show in the frame game');
  equal(preview.state().kind, 'scene', 'scene preview state');
  equal(
    preview.state().focusables.map((f) => f.label),
    ['Start'],
    'focus states of the scene',
  );
  // The scene preview never asks the game to show a component.
  assert(!game.calls.some((c) => c.method === 'preview.show'), 'no preview.show');
  let refused = '';
  await preview
    .receive({ type: 'variant', variant: 'x' })
    .catch((e: Error) => (refused = e.message));
  assert(refused.includes('previews the scene arena'), `variant refused: ${refused}`);
  game.close();

  // The dev server stops: the panel says so, then loads the frame again once it is back.
  stopDevServer();
  await waitFor(() => preview.state().devServer === 'missing', 'the panel to see the server gone');
  await devServer();
  await waitFor(
    () =>
      preview.state().devServer === 'running' && preview.state().url?.includes('blacklight-run=1'),
    'the panel to load the frame again',
    30_000,
  );
  game = await fakeGame(preview.clientId, handlers);
  await waitFor(() => preview.state().ready, 'the scene to show again');
  game.close();
  await closeAll();
});

test('Live Objects: Go to Scene sends the running game to another scene', async () => {
  await api();
  await devServer();
  const game = await fakeGame('game-goto', {
    goto: ({ scene }) => ({ scene }),
    objects: () => ({ scene: 'arena', objects: [] }),
  });
  equal(
    await vscode.commands.executeCommand('blacklight.gotoScene', 'arena'),
    { scene: 'arena' },
    'goto answered',
  );
  equal(
    game.calls.find((c) => c.method === 'goto')?.params,
    { scene: 'arena' },
    'the game received goto',
  );
  game.close();
});

test('UI component preview offers a preview file with sample props when needed', async () => {
  const { controllers } = await api();
  await devServer();
  writeFileSync(file('ui/score.ts'), 'export interface Entry { name: string; points: number }\n');
  writeFileSync(
    file('ui/ScoreCard.vue'),
    [
      '<script setup lang="ts">',
      "import type { Entry } from './score';",
      'defineProps<{ title: string; entries: Entry[]; compact?: boolean }>();',
      '</script>',
      '<template><div>{{ title }}</div></template>',
      '',
    ].join('\n'),
  );
  const previewFile = 'ui/ScoreCard.preview.ts';
  const declared = [
    { name: 'title', type: 'string', required: true },
    { name: 'entries', type: 'array', required: true },
    { name: 'compact', type: 'boolean', required: false },
  ];
  let hasFile = false;
  let placeholders = ['title', 'entries'];
  await vscode.commands.executeCommand(
    'blacklight.previewUi',
    vscode.Uri.file(file('ui/ScoreCard.vue')),
  );
  const preview = await waitFor(
    () => controllers.latest<UiPreviewController>('ui-preview'),
    'UI preview',
  );
  // The question about the missing file, answered "Create Preview File".
  const questions: string[] = [];
  preview.ask = async (message, ...buttons) => {
    questions.push(message);
    equal(buttons, ['Create Preview File', 'Continue Anyway', "Don't Show Again"], 'buttons');
    return 'Create Preview File';
  };
  const game = await fakeGame(preview.clientId, {
    'preview.show': ({ variant }) => ({
      previewFile,
      hasPreviewFile: hasFile,
      variant: variant ?? 'default',
      variants: ['default'],
      props: declared,
      placeholders,
    }),
    'ui.focusables': () => [],
  });
  // Required props and no preview file: the panel asks, then writes it.
  await waitFor(() => existsSync(file(previewFile)), 'the preview file to be written');
  equal(questions.length, 1, 'asked once');
  assert(questions[0]!.includes('title, entries have no value'), questions[0]!);
  const text = read(previewFile);
  assert(text.includes("title: 'Title',"), `sample title\n${text}`);
  assert(
    text.includes("{ name: 'Alex', points: 1250 }") &&
      text.includes("{ name: 'Sam', points: 980 }"),
    `sample entries from the imported interface\n${text}`,
  );
  assert(text.includes('// compact: true,'), `optional prop commented out\n${text}`);
  // The file lands on disk a moment before the panel records it.
  await waitFor(() => preview.state().created, 'the panel to report the written file');
  equal(preview.state().created, previewFile, 'panel reports the written file');

  // A variant that lacks a required prop: "Add missing props" fills it in.
  writeFileSync(file(previewFile), "export default {\n    title: 'Scores',\n};\n");
  hasFile = true;
  placeholders = ['entries'];
  await preview.receive({ type: 'reopen' });
  equal(await preview.receive({ type: 'addMissingProps' }), ['entries'], 'missing props added');
  const filled = read(previewFile);
  assert(
    filled.startsWith("export default {\n    title: 'Scores',\n    entries: [") &&
      filled.includes("      { name: 'Alex', points: 1250 },"),
    `entries added to the variant\n${filled}`,
  );
  game.close();
  await closeAll();

  // From the explorer, without a running game: read from the source alone.
  writeFileSync(
    file('ui/Badge.vue'),
    '<script setup lang="ts">\ndefineProps<{ label: string; count: number }>();\n</script>\n',
  );
  equal(
    await vscode.commands.executeCommand(
      'blacklight.createPreviewFile',
      vscode.Uri.file(file('ui/Badge.vue')),
    ),
    'ui/Badge.preview.ts',
    'command result',
  );
  const badge = read('ui/Badge.preview.ts');
  assert(badge.includes("label: 'Label',") && badge.includes('count: 5,'), badge);
  await closeAll();

  // "Continue Anyway" writes nothing; "Don't Show Again" stops the question.
  const settings = vscode.workspace.getConfiguration('blacklight.preview');
  writeFileSync(
    file('ui/Other.vue'),
    '<script setup lang="ts">\ndefineProps<{ title: string }>();\n</script>\n',
  );
  await vscode.commands.executeCommand(
    'blacklight.previewUi',
    vscode.Uri.file(file('ui/Other.vue')),
  );
  const other = await waitFor(() => {
    const latest = controllers.latest<UiPreviewController>('ui-preview');
    return latest?.screen === 'Other' ? latest : undefined;
  }, 'the second preview');
  other.ask = async () => 'Continue Anyway';
  equal(await other.offerPreviewFile(['title'], []), 'continued', 'continue anyway');
  assert(!existsSync(file('ui/Other.preview.ts')), 'no file written');
  other.ask = async () => "Don't Show Again";
  equal(await other.offerPreviewFile(['title'], []), 'muted', "don't show again");
  // getConfiguration() is a snapshot: read it again to see the update.
  equal(
    vscode.workspace.getConfiguration('blacklight.preview').get('missingFile'),
    'continue',
    'setting saved',
  );
  let asked = false;
  other.ask = async () => ((asked = true), undefined);
  equal(await other.offerPreviewFile(['title'], []), 'continued', 'not asked again');
  assert(!asked, 'no question once muted');
  await settings.update('missingFile', undefined, vscode.ConfigurationTarget.Global);
  await closeAll();
});

test('Debugging: launch configuration, live objects and variables, pause and step', async () => {
  const { launch, objects } = await api();
  const info = await devServer();
  const folder = vscode.workspace.workspaceFolders![0]!;
  const resolved = (await launch.resolveDebugConfigurationWithSubstitutedVariables(folder, {
    type: 'blacklight',
    request: 'launch',
    name: 'Debug game',
  })) as vscode.DebugConfiguration;
  equal(
    [resolved.type, resolved.url, comparablePath(String(resolved.webRoot))],
    ['chrome', info.url, comparablePath(join(workspace, '.blacklight'))],
    'browser debug session at the dev server',
  );
  equal(resolved.pathMapping, { '/@fs/': '/' }, 'files outside the Vite root map to disk');
  const hero = { id: 1, type: 'Hero', scene: 'arena', x: 60, y: 100, tags: [] };
  let hp = 3;
  const game = await fakeGame('game-debug', {
    objects: () => ({
      scene: 'arena',
      objects: [hero, { id: 2, type: 'Coin', scene: 'arena', x: 140, y: 100, tags: ['first'] }],
    }),
    inspect: () => ({
      core: { x: 60, y: 100, vx: 0 },
      data: { hp },
      state: {},
      behaviors: [{ enabled: true, data: { speed: 90 } }],
      behaviorNames: ['platformer'],
      animation: { name: 'idle' },
    }),
    set: ({ path, value }) => (path === 'hp' && (hp = Number(value)), {}),
    pause: () => ({ paused: true }),
    step: () => ({ step: 1 }),
    restart: () => ({ scene: 'arena' }),
  });
  // Laid out like a game editor's debugger: the game's state, the scene, its object types, the
  // instances of each type, and each instance's properties in groups.
  const roots = await objects.getChildren();
  equal(
    roots.map((n) =>
      n.kind === 'scene' ? `${n.name}:${n.objects.length}` : n.kind === 'game' ? 'game' : n.kind,
    ),
    ['game', 'arena:2'],
    'game state and scenes',
  );
  const status = objects.getTreeItem(roots[0]!);
  equal(status.label, 'Running', 'game running');
  assert(String(status.description).includes('2 objects'), `status ${String(status.description)}`);
  const types = await objects.getChildren(roots[1]);
  equal(
    types.map((n) => [objects.getTreeItem(n).label, objects.getTreeItem(n).description]),
    [
      ['Coin', '×1'],
      ['Hero', '×1'],
    ],
    'object types, sorted',
  );
  const heroes = await objects.getChildren(types[1]);
  equal(
    heroes.map((n) => objects.getTreeItem(n).label),
    ['Hero #1'],
    'instances of a type',
  );
  const groups = (await objects.getChildren(heroes[0])) as Extract<
    LiveNode,
    { kind: 'category' }
  >[];
  equal(
    groups.map((g) => g.category.label),
    ['Position', 'Movement', 'Values', 'platformer', 'Animation'],
    'property groups',
  );
  const values = (await objects.getChildren(groups[2])) as Extract<
    LiveNode,
    { kind: 'variable' }
  >[];
  equal(
    values.map((v) => v.path),
    ['hp'],
    'values',
  );
  equal(
    objects.getTreeItem(groups[3]!).checkboxState,
    vscode.TreeItemCheckboxState.Checked,
    'behavior switch',
  );
  await vscode.commands.executeCommand('blacklight.editVariable', values[0], 9);
  equal(hp, 9, 'variable edited in the game');
  await vscode.commands.executeCommand('blacklight.filterObjects', 'coin');
  const filtered = await objects.getChildren();
  equal(
    (filtered[1] as Extract<LiveNode, { kind: 'scene' }>).objects.map((o) => o.type),
    ['Coin'],
    'filter by type',
  );
  await vscode.commands.executeCommand('blacklight.clearObjectFilter');
  await vscode.commands.executeCommand('blacklight.pauseGame');
  await vscode.commands.executeCommand('blacklight.stepGame');
  await vscode.commands.executeCommand('blacklight.restartScene');
  equal(
    game.calls
      .filter((c) => ['pause', 'step', 'set', 'restart'].includes(c.method))
      .map((c) => c.method),
    ['set', 'pause', 'step', 'restart'],
    'commands reach the game',
  );
  const debuggers = (
    vscode.extensions.getExtension('blacklight.blacklight-vscode')!.packageJSON as {
      contributes: { debuggers: { type: string }[] };
    }
  ).contributes.debuggers;
  equal(debuggers[0]?.type, 'blacklight', 'debugger contributed');
  game.close();
});

/** Entry point called by @vscode/test-electron. */
// Last: it changes game.config.ts while the shared dev server runs.
test('Plugins view: modules with their source, config and live status; enable, remove', async () => {
  const { plugins } = await api();
  const config = read('game.config.ts');
  const document = await vscode.workspace.openTextDocument(file('game.config.ts'));
  const setup = new vscode.WorkspaceEdit();
  setup.replace(
    document.uri,
    new vscode.Range(0, 0, document.lineCount, 0),
    config.replace(
      '  pauseOnBlur: false,',
      '  pauseOnBlur: false,\n  modules: { score: { best: 3 }, ghost: {} },',
    ),
  );
  await vscode.workspace.applyEdit(setup);
  await document.save();
  mkdirSync(file('modules/score'), { recursive: true });
  writeFileSync(file('modules/score/score.module.ts'), 'export default {};\n');
  mkdirSync(file('modules/extra'), { recursive: true });
  writeFileSync(file('modules/extra/extra.module.ts'), 'export default {};\n');
  writeFileSync(file('modules/extra/README.md'), '# extra\n');
  try {
    const game = await fakeGame('game-modules', {
      modules: () => [
        {
          name: 'score',
          version: '1.0.0',
          state: 'ready',
          dependencies: [],
          setupMs: 2,
          api: ['best', 'submit'],
        },
      ],
    });
    const roots = (await waitFor<PluginNode[] | false>(async () => {
      const nodes = await plugins.getChildren();
      return nodes.some((n) => n.kind === 'module' && n.live) && nodes;
    }, 'modules with their live status')) as PluginNode[];
    const modules = roots.filter(
      (n): n is Extract<PluginNode, { kind: 'module' }> => n.kind === 'module',
    );
    equal(
      modules.map((n) => [n.module.name, n.module.source, n.module.enabled, n.live?.state]),
      [
        ['score', 'game', true, 'ready'],
        ['ghost', 'missing', true, undefined],
        ['extra', 'game', false, undefined],
      ],
      'modules',
    );
    const score = modules[0]!;
    assert(String(plugins.getTreeItem(score).description).includes('ready'), 'status in the row');
    const details = await plugins.getChildren(score);
    const text = details.map((d) => (d.kind === 'detail' ? `${d.label}: ${d.value}` : ''));
    assert(
      text.some((t) => t === 'Config: { best: 3 }'),
      `config shown: ${text.join(' | ')}`,
    );
    assert(
      text.some((t) => t.includes('game.modules.score: best, submit')),
      'API shown',
    );
    const ghost = (await plugins.getChildren(modules[1])).map((d) =>
      d.kind === 'detail' ? d.value : '',
    );
    assert(
      ghost.some((t) => t.includes('blacklight add ghost')),
      'missing module says how to add it',
    );
    // Open its config: game.config.ts at its entry.
    await vscode.commands.executeCommand('blacklight.openModuleConfig', score);
    const editor = vscode.window.activeTextEditor!;
    assert(editor.document.uri.fsPath.endsWith('game.config.ts'), 'config opened');
    assert(
      editor.document.lineAt(editor.selection.active.line).text.includes('modules:'),
      'cursor on the modules entry',
    );
    // Enable the local module that is not listed, remove the missing one.
    await vscode.commands.executeCommand('blacklight.enableModule', modules[2]);
    await vscode.commands.executeCommand('blacklight.removeModule', modules[1], true);
    const updated = read('game.config.ts');
    assert(
      /modules: \{ score: \{ best: 3 \}, extra: \{\} \}/.test(updated),
      `config edited: ${updated}`,
    );
    equal(
      await vscode.commands.executeCommand('blacklight.openModuleReadme', modules[2]),
      // fsPath, as the command returns it (lower-case drive letter on Windows).
      vscode.Uri.file(file('modules/extra/README.md')).fsPath,
      'readme',
    );
    game.close();
  } finally {
    // Through the open document: writing the file behind it makes later saves fail.
    const restore = new vscode.WorkspaceEdit();
    restore.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0), config);
    await vscode.workspace.applyEdit(restore);
    await document.save();
    await closeAll();
  }
});

test('Translations: diagnostics, completion, hover and the side-by-side table', async () => {
  const locales = file('locales');
  mkdirSync(locales, { recursive: true });
  writeFileSync(
    file('locales/en.json'),
    '{\n  "sign": { "inn": "Inn" },\n  "coins": { "one": "{count} coin", "other": "{count} coins" }\n}\n',
  );
  writeFileSync(file('locales/ja.json'), '{\n  "coins": { "other": "コイン{count}枚" }\n}\n');
  const source = `import { t } from '@blacklight/ui';\nexport const texts = [t('sign.inn'), t('sign.ni'), t('coins')];\n`;
  writeFileSync(file('ui/texts.ts'), source);
  const at = (path: string) => vscode.Uri.file(file(path));
  const codes = (path: string) =>
    vscode.languages
      .getDiagnostics(at(path))
      .filter((d) => d.source === 'Blacklight')
      .map((d) => `${d.range.start.line}:${d.range.start.character} ${String(d.code)}`);
  const document = await vscode.workspace.openTextDocument(at('ui/texts.ts'));
  await waitFor(() => codes('ui/texts.ts').length > 0, 'the unknown key underlined');
  equal(codes('ui/texts.ts'), ['1:40 unknown-key'], 'diagnostics in code');
  equal(codes('locales/ja.json'), ['0:0 missing-key'], 'diagnostics in the language file');

  const labels = await completions(
    'ui/probe.ts',
    `import { t } from '@blacklight/ui';\nt('sign.|');\n`,
  );
  assert(labels.includes('sign.inn'), `keys offered (got ${labels.join(', ')})`);
  const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
    'vscode.executeHoverProvider',
    document.uri,
    document.positionAt(source.indexOf('sign.inn') + 2),
  );
  const hover = hovers
    .flatMap((h) => h.contents)
    .map((c) => (typeof c === 'string' ? c : c.value))
    .join('\n');
  assert(/\*\*en\*\* Inn/.test(hover) && /\*\*ja\*\* \*missing\*/.test(hover), `hover: ${hover}`);

  // The link of the hover gives the file and the key.
  const table = await vscode.commands.executeCommand<TranslationsController>(
    'blacklight.openTranslations',
    document.uri,
    'sign.inn',
  );
  equal(table.state().filter?.key, 'sign.inn', 'the table looks for the key');
  equal(
    table.state().languages.map((l) => [l.tag, l.missing]),
    [
      ['en', 0],
      ['ja', 1],
    ],
    'languages',
  );
  await table.receive({ type: 'set', key: 'sign.inn', language: 'ja', value: '宿屋' });
  equal(
    read('locales/ja.json'),
    '{\n  "coins": { "other": "コイン{count}枚" },\n  "sign": {\n    "inn": "宿屋"\n  }\n}\n',
    'the file keeps its formatting',
  );
  await waitFor(() => codes('locales/ja.json').length === 0, 'the missing key gone');
  await table.receive({ type: 'add', key: 'sign.shop' });
  assert(/"inn": "Inn", "shop": ""/.test(read('locales/en.json')), read('locales/en.json'));
  let refused = '';
  await table
    .receive({ type: 'add', key: 'sign.shop' })
    .then(undefined, (e: Error) => (refused = e.message));
  assert(/exists already/.test(refused), `existing key refused: ${refused}`);

  await closeAll();
  rmSync(locales, { recursive: true });
  rmSync(file('ui/texts.ts'));
});

/** A tileset image for the maps of the tests: the hero's 16 × 16 sheet. */
function tilesetImage(): void {
  mkdirSync(file('assets'), { recursive: true });
  copyFileSync(file('objects/hero/hero@16x16.png'), file('assets/town@16x16.png'));
}

async function openMap(path: string): Promise<TilemapEditorController> {
  const { controllers } = await api();
  await vscode.commands.executeCommand(
    'vscode.openWith',
    vscode.Uri.file(file(path)),
    'blacklight.tilemapEditor',
  );
  return waitFor(() => {
    const editor = controllers.latest<TilemapEditorController>('tilemap');
    return editor?.document.uri.fsPath.endsWith(path.split('/').at(-1)!) ? editor : undefined;
  }, `the tile map editor of ${path}`);
}

/** The message of what `run` is refused with. */
async function refusal(run: Promise<unknown>): Promise<string> {
  return run.then(
    () => '',
    (error: Error) => error.message,
  );
}

test('Particle editor: new effect, one undo a change, checked, sync with the text (PE-01, PE-03)', async () => {
  const path = await vscode.commands.executeCommand<string>('blacklight.newParticles', {
    folder: 'objects/hero',
    name: 'Camp Fire',
    preset: 'fire',
  });
  equal(path, 'objects/hero/camp-fire.particles.json', 'path of the new effect');
  const { controllers } = await api();
  const editor = await waitFor(
    () => controllers.latest<ParticlesEditorController>('particles'),
    'the particle editor',
  );
  const { document } = editor;
  equal(
    vscode.languages.getDiagnostics(document.uri).map((d) => d.message),
    [],
    'a new effect follows the schema',
  );
  const before = document.getText();
  const { effect } = editor.state();
  assert(effect?.additive === true, 'the fire is read');
  await editor.receive({ type: 'draft', effect: { ...effect, rate: 5 } });
  equal(document.getText(), before, 'a slider that moves writes nothing');
  await editor.receive({ type: 'change', effect: { ...effect, rate: 5 } });
  equal(editor.state().effect?.rate, 5, 'rate after the change');
  await editor.receive({ type: 'undo' });
  await waitFor(() => document.getText() === before, 'one undo for each change');
  const refused = await refusal(
    editor.receive({ type: 'change', effect: { ...effect, rate: 'many' } }),
  );
  assert(/^rate /.test(refused), `a wrong value is refused: ${refused}`);
  equal(document.getText(), before, 'and nothing is written');
  await editor.receive({ type: 'preset', name: 'rain' });
  equal(editor.state().effect?.align, true, 'another effect to start from');
  const again = await refusal(
    Promise.resolve(
      vscode.commands.executeCommand('blacklight.newParticles', {
        folder: 'objects/hero',
        name: 'camp-fire',
        preset: 'smoke',
      }),
    ),
  );
  assert(document.getText() !== '' && !/undefined/.test(again), 'an existing effect stays');
  equal(editor.state().effect?.align, true, 'the existing file was not overwritten');
  await document.save();
});

test('Tile map editor: new map, painting, one undo a gesture, sync with the text (TIL-01, TIL-05)', async () => {
  tilesetImage();
  const path = await vscode.commands.executeCommand<string>('blacklight.newTilemap', {
    folder: 'scenes/arena',
    name: 'Old Town',
    image: 'assets/town@16x16.png',
    columns: 6,
    rows: 4,
  });
  equal(path, 'scenes/arena/old-town.tilemap.json', 'path of the new map');
  const editor = await openMap(path);
  const { map, images, scene, choices } = editor.state();
  equal(scene, 'arena', 'scene of the map');
  equal(
    [map!.columns, map!.rows, map!.cellWidth, map!.layers!.map((l) => l.type)],
    [6, 4, 16, ['tiles', 'objects']],
    'new map',
  );
  assert(
    images['town@16x16']?.includes('town%4016x16.png'),
    `tileset image found: ${JSON.stringify(images)}`,
  );
  assert(
    choices.some((c) => c.ref === 'town@16x16'),
    'images to choose from',
  );
  const document = editor.document;
  equal(
    vscode.languages.getDiagnostics(document.uri).map((d) => d.message),
    [],
    'a new map follows the schema',
  );

  const before = document.getText();
  const first = editor.state().rev;
  const second = await editor.receive({
    type: 'edits',
    base: first,
    edits: [{ op: 'cells', layer: 0, cells: [0, 2, 1, 2, 7, 3] }],
  });
  const lines = (text: string) => text.split('\n');
  const changed = lines(document.getText()).filter((l, i) => l !== lines(before)[i]);
  equal(
    changed.map((l) => l.trim()),
    ['2, 2, 0, 0, 0, 0,', '0, 3, 0, 0, 0, 0,'],
    'only the painted rows change',
  );
  await editor.receive({
    type: 'edits',
    base: second,
    edits: [{ op: 'cells', layer: 0, cells: [0, 5] }],
  });
  await editor.receive({ type: 'undo' });
  await waitFor(
    () => editor.state().map!.layers![0]!.type === 'tiles' && tiles(editor)[0] === 2,
    'undo',
  );
  await editor.receive({ type: 'undo' });
  await waitFor(() => document.getText() === before, 'one undo for each gesture');
  await editor.receive({ type: 'redo' });
  await waitFor(() => tiles(editor)[7] === 3, 'redo');

  // An edit made on a version that is gone is refused, and the page gets the real map.
  const stale = await refusal(
    editor.receive({
      type: 'edits',
      base: first,
      edits: [{ op: 'cells', layer: 0, cells: [0, 9] }],
    }),
  );
  assert(/changed outside/.test(stale), `stale edit refused: ${stale}`);
  equal(tiles(editor)[0], 2, 'the map is untouched');

  // The text is edited elsewhere: the editor follows, and unknown fields stay.
  const edit = new vscode.WorkspaceEdit();
  const at = document.getText().indexOf('"columns"');
  edit.insert(document.uri, document.positionAt(at), '"author": { "name": "me" }, ');
  await vscode.workspace.applyEdit(edit);
  await waitFor(() => editor.state().map?.author, 'the edit of the text');
  await editor.receive({
    type: 'edits',
    edits: [
      {
        op: 'layer.add',
        at: 1,
        layer: { type: 'tiles', name: 'roofs', tiles: new Array(24).fill(0) },
      },
      { op: 'map', patch: { projection: 'staggered' } },
    ],
  });
  await editor.receive({ type: 'save' });
  const saved = read(path);
  assert(saved.includes('"author": { "name": "me" }'), 'unknown field kept');
  const json = JSON.parse(saved) as { projection: string; layers: { name: string }[] };
  equal(
    [json.projection, json.layers.map((l) => l.name)],
    ['staggered', ['ground', 'roofs', 'objects']],
    'layers and projection saved',
  );

  // What is not an edit is refused.
  for (const edits of [
    [{ op: 'cells', layer: 0, cells: [0, -1] }],
    [{ op: 'cells', layer: 9, cells: [0, 1] }],
    [{ op: 'map', patch: { __proto__x: 1 } }],
    'nothing',
  ])
    assert(
      await refusal(editor.receive({ type: 'edits', edits })),
      `refused: ${JSON.stringify(edits)}`,
    );
  equal(read(path), document.getText(), 'a refused edit changes nothing');

  // A broken text says so, and the editor comes back with the text.
  const good = document.getText();
  const broken = new vscode.WorkspaceEdit();
  broken.insert(document.uri, new vscode.Position(0, 0), 'x');
  await vscode.workspace.applyEdit(broken);
  await waitFor(() => editor.state().error, 'the error of the text');
  await editor.receive({ type: 'undo' });
  await waitFor(() => !editor.state().error && document.getText() === good, 'the map is back');
  await closeAll();
  rmSync(file(path));
});

const tiles = (editor: TilemapEditorController): number[] => {
  const layer = layersOf(editor.state().map!)[0]!;
  return layer.type === 'tiles' ? layer.tiles : [];
};

test('Tile map editor: terrains, tile rules, objects with their types; old files (TIL-02 to TIL-04)', async () => {
  tilesetImage();
  const path = 'scenes/arena/cave.tilemap.json';
  // A file of one layer, written by hand.
  const old = `{
  "columns": 3, "rows": 2,
  "tileset": { "image": "town@16x16", "tileWidth": 16, "tileHeight": 16, "note": "by hand" },
  "solid": true,
  "tiles": [1, 0, 0,
            0, 0, 2]
}
`;
  writeFileSync(file(path), old);
  const editor = await openMap(path);
  equal(tiles(editor), [1, 0, 0, 0, 0, 2], 'the single layer');
  await editor.receive({ type: 'edits', edits: [{ op: 'cells', layer: 0, cells: [1, 4] }] });
  equal(
    editor.document.getText(),
    old.replace('[1, 0, 0,', '[1, 4, 0,'),
    'an old file keeps its shape and its formatting',
  );
  const needs = await refusal(
    editor.receive({
      type: 'edits',
      edits: [{ op: 'layer.add', at: 1, layer: { type: 'objects', name: 'objects', objects: [] } }],
    }),
  );
  assert(/convert it/.test(needs), `an old file has no list of layers: ${needs}`);
  await editor.receive({
    type: 'edits',
    edits: [
      { op: 'convert' },
      { op: 'layer.add', at: 1, layer: { type: 'objects', name: 'objects', objects: [] } },
      {
        op: 'tileset.update',
        tileset: 0,
        patch: {
          terrains: [
            {
              name: 'rock',
              mode: 'edge',
              tiles: [
                { tile: 1, mask: 0 },
                { tile: 2, mask: 4 },
              ],
            },
          ],
        },
      },
      {
        op: 'tiles.update',
        tileset: 0,
        tiles: [3],
        count: 8,
        patch: {
          collision: 'solid',
          shape: [
            [0, 16],
            [16, 0],
            [16, 16],
          ],
        },
      },
      { op: 'tiles.update', tileset: 0, tiles: [4], count: 8, patch: { collision: 'jumpThru' } },
      {
        op: 'tiles.update',
        tileset: 0,
        tiles: [5],
        count: 8,
        patch: { animation: { frames: [5, 6], fps: 4 } },
      },
    ],
  });

  // Types: the game's own objects with their fields, then the engine's.
  const { types, names } = editor.state();
  const coin = types.find((t) => t.name === 'Coin');
  assert(coin?.from === 'game', `the objects of the game: ${types.map((t) => t.name).join()}`);
  assert(
    types.some((t) => t.name === 'TriggerZone') && types.some((t) => t.name === 'WaterZone'),
    'zones',
  );
  assert(!types.some((t) => t.name === 'Npc'), 'no RPG types without the package');
  assert(names.scene.includes('arena') && names.object.includes('Hero'), 'names to refer to');
  const manifest = read('package.json');
  writeFileSync(file('package.json'), manifest.replace('"vue":', '"@blacklight/rpg": "*", "vue":'));
  writeFileSync(file('assets/refresh.json'), '{}');
  await waitFor(
    () => editor.state().types.some((t) => t.name === 'Npc'),
    'the types of the RPG kit',
  );
  writeFileSync(file('package.json'), manifest);
  rmSync(file('assets/refresh.json'));

  await editor.receive({
    type: 'edits',
    edits: [
      {
        op: 'objects.add',
        layer: 1,
        objects: [
          { id: 1, type: 'Coin', name: 'bonus', x: 8, y: 8, properties: { value: 5 } },
          {
            id: 2,
            type: 'TriggerZone',
            shape: 'polygon',
            x: 16,
            y: 0,
            points: [
              [0, 0],
              [16, 0],
              [16, 16],
            ],
          },
          { id: 3, type: 'WaterZone', shape: 'rectangle', x: 0, y: 16, width: 32, height: 16 },
        ],
      },
    ],
  });
  await editor.receive({ type: 'save' });
  const saved = read(path);
  assert(
    saved.includes(
      '{ "id": 1, "name": "bonus", "type": "Coin", "x": 8, "y": 8, "properties": { "value": 5 } }',
    ),
    `an object on its line: ${saved}`,
  );
  const tileset = (JSON.parse(saved) as { tilesets: Record<string, unknown>[] }).tilesets[0]!;
  equal(
    [tileset.note, tileset.jumpThru, tileset.animated, Object.keys(tileset.shapes as object)],
    ['by hand', [4], { '5': { frames: [5, 6], fps: 4 } }, ['3']],
    'rules of the tiles',
  );
  // Only the field the test added is unknown to the schema.
  const problems = await waitFor(() => {
    const found = vscode.languages.getDiagnostics(editor.document.uri);
    return found.length ? found : undefined;
  }, 'the schema');
  equal(
    problems.map((d) => d.message),
    ['Property note is not allowed.'],
    'the saved map follows the schema',
  );
  await closeAll();
  rmSync(file(path));
});

test('Profiler: frames of the running game, sources, recordings saved and compared (PRO-02, PRO-03)', async () => {
  let sent = 0;
  let session = 'one';
  const entry = { id: 0, kind: 'object', name: 'Hero', source: 'objects/hero/hero.object.ts' };
  const answer = (frames: unknown[]) => ({
    session,
    running: true,
    game: 'Test',
    step: 16,
    entries: [entry],
    frames,
    dropped: 0,
    warnings: [],
  });
  const game = await fakeGame('game-profile', {
    'profile.start': () => answer([]),
    'profile.read': () => {
      const index = sent++;
      const work = index === 1 ? 30 : 2;
      return answer([
        {
          index,
          at: index * 16,
          interval: 16,
          work,
          steps: 1,
          objects: 3,
          culled: 0,
          drawCalls: 5,
          times: [[0, work, 1]],
        },
      ]);
    },
    'profile.stop': () => ({ running: false }),
  });
  const { controllers } = await api();
  await vscode.commands.executeCommand('blacklight.openProfiler');
  const profiler = await waitFor(
    () => controllers.latest<ProfilerController>('profiler'),
    'the profiler',
  );
  await waitFor(() => profiler.state().kept >= 3, 'frames of the running game');
  equal(profiler.state().rows[0]?.name, 'Hero', 'what takes time');
  equal(
    (game.calls.filter((c) => c.method === 'profile.read')[1]?.params as { since?: number }).since,
    0,
    'only new frames are asked for',
  );

  await profiler.receive({ type: 'select', index: 1 });
  equal(profiler.state().rows[0]?.ms, 30, 'one frame');
  await profiler.receive({ type: 'select' });
  equal(
    await profiler.receive({ type: 'source', path: entry.source }),
    entry.source,
    'a click opens the source',
  );
  const outside = await refusal(profiler.receive({ type: 'source', path: '../../etc/passwd' }));
  assert(/not a file of this game/.test(outside), `a path outside is refused: ${outside}`);

  await profiler.receive({ type: 'stop' });
  equal(profiler.state().status, 'stopped', 'stopped');
  assert(
    game.calls.some((c) => c.method === 'profile.stop'),
    'the game is let go',
  );
  const { kept } = profiler.state();
  const target = vscode.Uri.file(file('before.profile.json'));
  profiler.askSave = async () => target;
  profiler.askOpen = async () => target;
  equal(await profiler.receive({ type: 'save' }), 'before.profile.json', 'saved');
  await profiler.receive({ type: 'compare' });
  equal(profiler.state().baseline?.totals.frames, kept, 'compared with the recording');

  // The page is loaded again after a fix: another session, measured from nothing.
  session = 'two';
  sent = 2;
  await profiler.receive({ type: 'start' });
  await waitFor(() => profiler.state().kept > 0 && profiler.state().status === 'running', 'again');
  assert(profiler.state().kept < 10, 'the frames of the old session are gone');
  assert((profiler.state().rows[0]?.before ?? 0) > 2, 'each line has what it took before');
  await profiler.receive({ type: 'open' });
  equal(profiler.state().mode, 'file', 'a recording is shown');
  equal(profiler.state().kept, kept, 'all its frames');
  await profiler.receive({ type: 'close' });
  equal(profiler.state().mode, 'live', 'back to the game');
  await profiler.receive({ type: 'stop' });
  game.close();
  await closeAll();
  rmSync(target.fsPath);
});

test('Tile map editor: the running game gets each edit before it is saved (TIL-05)', async () => {
  tilesetImage();
  const path = 'scenes/arena/live.tilemap.json';
  const map = {
    columns: 2,
    rows: 1,
    cellWidth: 16,
    cellHeight: 16,
    tilesets: [{ image: 'town@16x16', tileWidth: 16, tileHeight: 16 }],
    layers: [{ type: 'tiles', name: 'ground', tiles: [1, 1] }],
  };
  writeFileSync(file(path), JSON.stringify(map));
  const game = await fakeGame('game-map', {
    hello: () => ({}),
    'editor.tilemap': () => ({ layers: 1, maps: 1 }),
  });
  const editor = await openMap(path);
  type Call = { file: string; saved: typeof map; map: typeof map };
  const last = () =>
    game.calls.filter((c) => c.method === 'editor.tilemap').at(-1)?.params as unknown as Call;
  // The game ran before the editor was opened.
  await waitFor(() => editor.state().live.maps === 1, 'the running game found');
  await editor.receive({ type: 'edits', edits: [{ op: 'cells', layer: 0, cells: [1, 3] }] });
  await waitFor(() => last()?.map.layers[0]!.tiles[1] === 3, 'the edit in the game');
  equal([last().file, last().saved.layers[0]!.tiles], [path, [1, 1]], 'path and saved map');
  await editor.receive({ type: 'undo' });
  await waitFor(() => last().map.layers[0]!.tiles[1] === 1, 'the undo in the game');
  await editor.receive({ type: 'edits', edits: [{ op: 'cells', layer: 0, cells: [0, 2] }] });
  await editor.receive({ type: 'save' });
  await editor.receive({ type: 'edits', edits: [{ op: 'cells', layer: 0, cells: [1, 2] }] });
  await waitFor(() => last().map.layers[0]!.tiles[1] === 2, 'an edit after saving');
  equal(last().saved.layers[0]!.tiles, [2, 1], 'what is on disk is told with it');
  game.close();
  await closeAll();
  rmSync(file(path));
});

test('Tile map editor: a real game in a headless browser follows (TIL-05, needs BLACKLIGHT_TEST_BROWSER)', async () => {
  const browser = process.env.BLACKLIGHT_TEST_BROWSER;
  if (!browser) return console.log('        not run: BLACKLIGHT_TEST_BROWSER is not set');
  tilesetImage();
  const path = 'scenes/meadow/meadow.tilemap.json';
  const map = {
    columns: 6,
    rows: 4,
    cellWidth: 16,
    cellHeight: 16,
    tilesets: [{ image: 'town@16x16', tileWidth: 16, tileHeight: 16 }],
    layers: [
      { type: 'tiles', name: 'ground', tiles: new Array(24).fill(1) },
      { type: 'objects', name: 'objects', objects: [] },
    ],
  };
  mkdirSync(file('scenes/meadow'), { recursive: true });
  writeFileSync(file(path), JSON.stringify(map, null, 2));
  writeFileSync(
    file('scenes/meadow/meadow.scene.ts'),
    `import { loadTilemap, Scene } from '@blacklight/core';
import map from './meadow.tilemap.json';

export default class Meadow extends Scene {
  static override assets = ['@assets/town@16x16.png'];
  override create() {
    loadTilemap(this, map);
  }
}
`,
  );
  const info = await devServer();
  const profile = mkdtempSync(join(tmpdir(), 'blacklight-browser-'));
  const tab = spawn(
    browser,
    [
      '--headless=new',
      '--enable-logging=stderr',
      '--no-sandbox',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      `--user-data-dir=${profile}`,
      `${info.url.replace(/\/$/, '')}/?blacklight-client=browser`,
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let output = '';
  tab.stderr.on('data', (chunk: Buffer) => {
    const lines = chunk.toString().split('\n');
    output = (output + lines.filter((l) => !/dbus|DBus/.test(l)).join('\n')).slice(-4000);
  });
  tab.on('error', (error) => (output += error.message));
  tab.on('exit', (code) => (output += `\n(exited with code ${code})`));
  try {
    const { live } = await api();
    const client = await live.connect(vscode.Uri.file(file(path)));
    const ask = <T>(method: string, params: Record<string, unknown> = {}) =>
      client.request<T>(method, params, { target: 'browser', timeout: 10_000 });
    await waitFor(
      () =>
        ask('hello').then(
          () => true,
          () => false,
        ),
      'the game',
      60_000,
    ).catch((error: Error) => {
      throw new Error(`${error.message}. The browser said: ${output}`);
    });
    await waitFor(
      () =>
        ask('goto', { scene: 'meadow' }).then(
          () => true,
          () => false,
        ),
      'the scene',
      30_000,
    );
    const picture = async () => JSON.stringify(await ask('editor.snapshot', { scene: 'meadow' }));
    const coins = async () =>
      (await ask<{ objects: { type: string; x: number; y: number }[] }>('objects')).objects
        .filter((o) => o.type === 'Coin')
        .map(({ x, y }) => [x, y]);
    const editor = await openMap(path);
    await waitFor(
      () => editor.state().live.maps === 1,
      `the map on screen: ${JSON.stringify(editor.state().live)}`,
    );
    const before = await picture();
    await editor.receive({
      type: 'edits',
      edits: [{ op: 'cells', layer: 0, cells: [7, 3, 8, 3] }],
    });
    await waitFor(async () => (await picture()) !== before, 'the painted tiles on screen');
    const painted = await picture();
    await editor.receive({
      type: 'edits',
      edits: [{ op: 'objects.add', layer: 1, objects: [{ id: 1, type: 'Coin', x: 40, y: 24 }] }],
    });
    await waitFor(async () => (await coins()).length === 1, 'the coin in the game');
    equal(await coins(), [[40, 24]], 'where the coin is');
    await editor.receive({
      type: 'edits',
      edits: [{ op: 'objects.update', layer: 1, objects: [{ id: 1, patch: { x: 56 } }] }],
    });
    await waitFor(async () => (await coins())[0]?.[0] === 56, 'the coin moved');
    await editor.receive({ type: 'undo' });
    await editor.receive({ type: 'undo' });
    await waitFor(async () => (await coins()).length === 0, 'the coin undone');
    equal((await picture()) === painted, true, 'the tiles stay painted');
    // Saving reloads the module in the game: the scene goes on, with the same tiles.
    await editor.receive({ type: 'save' });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    equal((await picture()) === painted, true, 'the same picture after saving');
    await editor.receive({
      type: 'edits',
      edits: [{ op: 'cells', layer: 0, cells: [7, 1, 8, 1] }],
    });
    await waitFor(async () => (await picture()) === before, 'an edit after saving');
    equal(editor.state().live, { status: 'connected', maps: 1 }, 'still live');
  } finally {
    tab.kill();
    await closeAll();
    await new Promise((resolve) => setTimeout(resolve, 500));
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    rmSync(file('scenes/meadow'), { recursive: true });
  }
});

export async function run(): Promise<void> {
  const failures: string[] = [];
  // BLACKLIGHT_TEST_ONLY=tile runs the tests whose name holds that text.
  const only = process.env.BLACKLIGHT_TEST_ONLY?.toLowerCase() ?? '';
  const chosen = tests.filter(([name]) => name.toLowerCase().includes(only));
  await api();
  try {
    for (const [name, body] of chosen) {
      const start = Date.now();
      try {
        await body();
        console.log(`  ok    ${name} (${Date.now() - start} ms)`);
      } catch (error) {
        failures.push(name);
        console.log(
          `  FAIL  ${name}\n        ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
        );
      }
    }
  } finally {
    stopDevServer();
  }
  console.log(`\n${chosen.length - failures.length}/${chosen.length} passed`);
  if (failures.length) throw new Error(`${failures.length} failed: ${failures.join('; ')}`);
}

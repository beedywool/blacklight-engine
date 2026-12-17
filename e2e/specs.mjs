// What each e2e spec plays and which code it is there to test. `pnpm check` uses it to run only the
// specs a change is about, two specs that use the same folder never at once, and CI to give its
// runners equal work. scripts/check.test.mjs fails when a spec is missing here.
//
// - uses: folders the spec builds or serves. A change in one always runs the spec.
// - covers: code the spec is the test of. A change there runs it too. Code it only depends on (the
//   core, for nearly all of them) is for `pnpm check --all` and CI.
// - seconds: how long it takes alone, to share the work; a rough value is enough.
// - pages: how many it plays at once in one worker.
// - display: opens a window (Electron), so it needs a virtual display.

const core = (...names) => names.map((name) => `packages/core/src/${name}`);

export const SPECS = {
  'browsers.spec.ts': { uses: [], covers: [], seconds: 60 },
  'compressed-images.spec.ts': {
    uses: ['e2e/fixtures/compressed'],
    covers: [...core('compressed.ts', 'assets.ts'), 'packages/cli/src/compress.ts'],
    seconds: 15,
  },
  'core-maps.spec.ts': {
    uses: ['e2e/fixtures/runtime'],
    covers: core('objects', 'pathfinding.ts'),
    seconds: 10,
  },
  'create-empty.spec.ts': {
    uses: ['templates/empty'],
    covers: ['packages/create/src', 'packages/cli/src'],
    seconds: 10,
  },
  'desktop.spec.ts': {
    uses: ['e2e/fixtures/desktop'],
    covers: ['packages/native/src', 'packages/cli/src/targets'],
    seconds: 90,
    display: true,
  },
  'docs.spec.ts': {
    uses: ['docs/.vitepress', 'docs/runner', 'docs/scripts', 'docs/examples/playground'],
    covers: [],
    seconds: 60,
    workers: 2,
  },
  'docs-examples.spec.ts': {
    uses: ['docs/.vitepress/theme', 'docs/runner', 'docs/examples', 'docs/guide', 'docs/tutorials'],
    covers: [],
    seconds: 200,
    pages: 4,
  },
  'gameplay.spec.ts': {
    uses: ['e2e/fixtures/gameplay'],
    covers: core('behaviors', 'camera.ts', 'collision', 'input', 'objects', 'scene.ts'),
    seconds: 15,
  },
  'getting-started.spec.ts': {
    uses: ['docs/examples/getting-started', 'docs/guide/getting-started.md'],
    covers: ['packages/create/src'],
    seconds: 15,
  },
  'guide-captures.spec.ts': {
    uses: ['docs/guide/getting-started.md', 'docs/guide/installation.md'],
    covers: [],
    seconds: 60,
    display: true,
  },
  'hub.spec.ts': { uses: ['packages/hub'], covers: [], seconds: 30 },
  'lights.spec.ts': {
    uses: ['e2e/fixtures/lights'],
    covers: ['packages/lights/src'],
    seconds: 35,
  },
  'mobile-android.spec.ts': { uses: [], covers: [], seconds: 1 },
  'mobile-ios.spec.ts': { uses: [], covers: [], seconds: 1 },
  'mobile-web.spec.ts': {
    uses: ['e2e/fixtures/mobile'],
    covers: ['packages/mobile/src', ...core('input')],
    seconds: 20,
  },
  'modules.spec.ts': {
    uses: ['servers/reference'],
    covers: ['packages/modules', 'packages/registry/src', 'packages/cli/src/modules.ts'],
    seconds: 25,
  },
  'net.spec.ts': {
    uses: ['e2e/fixtures/net'],
    covers: ['packages/net/src', 'servers/relay/src'],
    seconds: 25,
  },
  'party-game.spec.ts': { uses: ['templates/party-game'], covers: [], seconds: 140 },
  'platformer.spec.ts': { uses: ['templates/platformer'], covers: [], seconds: 25 },
  'pwa.spec.ts': {
    uses: [],
    covers: ['packages/cli/src/pwa.ts'],
    seconds: 15,
  },
  'release.spec.ts': {
    uses: ['templates/empty'],
    covers: ['packages/cli/src/vite.ts', 'packages/cli/src/security.ts'],
    seconds: 25,
  },
  'rpg-battle.spec.ts': {
    uses: ['e2e/fixtures/rpg-battle'],
    covers: ['packages/rpg/src'],
    seconds: 45,
  },
  'rpg-kit.spec.ts': { uses: ['e2e/fixtures/rpg-kit'], covers: ['packages/rpg/src'], seconds: 40 },
  'rpg-template.spec.ts': { uses: ['templates/rpg'], covers: [], seconds: 100 },
  'runtime.spec.ts': { uses: ['e2e/fixtures/runtime'], covers: core(''), seconds: 15 },
  'security.spec.ts': {
    uses: ['e2e/fixtures/desktop'],
    covers: ['packages/cli/src/security.ts', 'packages/native/src'],
    seconds: 15,
  },
  'sequence-editor.spec.ts': {
    uses: ['e2e/fixtures/tooling'],
    covers: [
      'packages/vscode/webview/sequence.ts',
      'packages/vscode/webview/common.ts',
      'packages/vscode/src/editors/sequence.ts',
      'packages/vscode/src/core/sequence.ts',
      'packages/sequencer/src/preview.ts',
    ],
    seconds: 20,
  },
  'sequencer.spec.ts': {
    uses: ['e2e/fixtures/tooling'],
    covers: ['packages/sequencer/src'],
    seconds: 15,
  },
  'templates.spec.ts': {
    uses: ['templates'],
    covers: [],
    seconds: 60,
    workers: 3,
  },
  'three.spec.ts': {
    uses: ['templates/2d-with-3d'],
    covers: ['packages/three/src'],
    seconds: 90,
    exclusive: true,
  },
  'tooling.spec.ts': {
    uses: ['e2e/fixtures/tooling'],
    covers: ['packages/cli/src/vite.ts', 'packages/cli/src/tooling.ts', ...core('debug')],
    seconds: 20,
  },
  'ui.spec.ts': { uses: ['templates/persona-menu'], covers: ['packages/ui/src'], seconds: 35 },
  'visual-novel.spec.ts': { uses: ['templates/visual-novel'], covers: [], seconds: 35 },
  'water.spec.ts': {
    uses: ['e2e/fixtures/water'],
    covers: ['packages/physics/src', ...core('objects/zones.ts')],
    seconds: 45,
  },
};

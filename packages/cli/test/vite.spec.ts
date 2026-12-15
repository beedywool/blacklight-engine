import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { hardening } from '../src/security';
import { createViteConfig, prepareProject } from '../src/vite';

let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function game(): string {
  dir = mkdtempSync(join(tmpdir(), 'blacklight-cli-'));
  writeFileSync(join(dir, 'game.config.ts'), 'export default {};\n');
  mkdirSync(join(dir, 'scenes', 'title'), { recursive: true });
  return dir;
}

describe('prepareProject', () => {
  it('writes the generated entry', () => {
    const generated = prepareProject(game());
    expect(readFileSync(join(generated, 'index.html'), 'utf8')).toContain('src="./main.ts"');
    expect(readFileSync(join(generated, 'main.ts'), 'utf8')).toContain(
      "import.meta.glob('../scenes/*/*.scene.{ts,js}')",
    );
  });

  it("emulates a touch screen for the component preview's mobile view, before the game starts", () => {
    const dir = game();
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'g', dependencies: { '@blacklight/ui': '*' } }),
    );
    const main = readFileSync(join(prepareProject(dir), 'main.ts'), 'utf8');
    const touch = main.indexOf("has('blacklight-preview-touch')");
    expect(touch).toBeGreaterThan(-1);
    expect(main.indexOf('emulateTouch()')).toBeGreaterThan(touch);
    expect(main.indexOf('await createGame(')).toBeGreaterThan(touch);
    expect(main).toContain("background: background as 'checker'");
    expect(main).toContain(
      "if (preview || previewScene) (await import('@blacklight/ui/preview')).forwardZoomGestures();",
    );
  });

  it('previews one scene that cannot leave, and keeps previews out of untargeted requests', () => {
    for (const ui of [true, false]) {
      const dir = game();
      if (ui)
        writeFileSync(
          join(dir, 'package.json'),
          JSON.stringify({ name: 'g', dependencies: { '@blacklight/ui': '*' } }),
        );
      const main = readFileSync(join(prepareProject(dir), 'main.ts'), 'utf8');
      expect(main).toContain(".get('blacklight-preview-scene')");
      expect(main).toMatch(/startScene: [^}]*!previewScene/);
      const lock = main.indexOf(
        'if (previewScene) await debug.lockScene(game)(previewScene as never);',
      );
      expect(lock).toBeGreaterThan(-1);
      // The scene runs before the channel says hello: the panel shows it at once.
      expect(main.indexOf('debug.installDebugChannel(')).toBeGreaterThan(lock);
      expect(main).toContain(
        ui
          ? 'targetedOnly: !!(editor || previewScene || preview)'
          : 'targetedOnly: !!(editor || previewScene)',
      );
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('tells the dev tools why the game did not start', () => {
    const main = readFileSync(join(prepareProject(game()), 'main.ts'), 'utf8');
    expect(main).toMatch(/import\.meta\.hot\?\.send\('blacklight:debug'/);
    expect(main).toContain("type: 'error'");
  });

  it("imports the game's ui/style.css after the engine's when there is one", () => {
    const root = game();
    expect(readFileSync(join(prepareProject(root), 'main.ts'), 'utf8')).not.toContain(
      'ui/style.css',
    );
    mkdirSync(join(root, 'ui'));
    writeFileSync(join(root, 'ui', 'style.css'), 'body { margin: 0; }\n');
    expect(readFileSync(join(prepareProject(root), 'main.ts'), 'utf8')).toContain(
      "import '../ui/style.css';",
    );
  });

  it('explains what to do outside a game folder', () => {
    dir = mkdtempSync(join(tmpdir(), 'blacklight-cli-'));
    expect(() => prepareProject(dir)).toThrow(/create-blacklight\.tgz my-game/);
  });
});

describe('createViteConfig', () => {
  it('roots Vite in the generated folder and builds to dist/', () => {
    const root = game();
    const config = createViteConfig(root);
    expect(config.root).toBe(join(root, '.blacklight'));
    expect(config.build?.outDir).toBe(join(root, 'dist'));
    expect(config.base).toBe('./');
  });

  it('pre-bundles the dependencies of the excluded UI package', () => {
    const { optimizeDeps } = createViteConfig(game());
    expect(optimizeDeps?.exclude).toContain('@blacklight/ui');
    expect(optimizeDeps?.include).toEqual(
      expect.arrayContaining([
        '@blacklight/ui > pixi.js',
        '@blacklight/ui > inkjs',
        '@blacklight/ui > motion',
      ]),
    );
  });
});

describe('hardening', () => {
  it('obfuscates after Vite has read the chunks to find the stylesheets of lazy chunks', () => {
    const plugin = hardening({ root: tmpdir() });
    expect(plugin.enforce).toBe('post');
    expect(plugin.generateBundle).toMatchObject({ order: 'post' });
  });
});

import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vue from '@vitejs/plugin-vue';
import { build } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assembleScreen,
  locateScreenLine,
  readScreenParts,
  screenOfPart,
  screenParts,
} from '../src/screen-parts';
import { remapOutput } from '../src/typecheck';

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

const SCRIPT = '<script setup lang="ts">\nconst count = 1;\n</script>\n';

function screen(files: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), 'blacklight-screen-'));
  dir = folder;
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  return join(folder, 'Hud.vue');
}

describe('assembleScreen', () => {
  it('appends the parts after the .vue, which keeps its lines', () => {
    const { text, regions } = assembleScreen(SCRIPT, {
      template: { file: 'Hud.html', text: '<p>{{ count }}</p>\n<b>x</b>\n' },
      style: { file: 'Hud.css', text: 'p { color: red; }' },
      'global-style': { file: 'Hud.global.css', text: 'body { margin: 0; }\n' },
    });
    expect(text).toBe(
      `${SCRIPT}<template>\n<p>{{ count }}</p>\n<b>x</b>\n</template>\n<style scoped>\np { color: red; }\n</style>\n<style>\nbody { margin: 0; }\n</style>\n`,
    );
    expect(regions.map(({ part, firstLine, lines }) => [part, firstLine, lines])).toEqual([
      ['template', 5, 2],
      ['style', 9, 1],
      ['global-style', 12, 1],
    ]);
    const lines = text.split('\n');
    expect(lines[regions[0]!.firstLine - 1]).toBe('<p>{{ count }}</p>');
    expect(text.slice(regions[1]!.offset, regions[1]!.offset + regions[1]!.length)).toBe(
      'p { color: red; }',
    );
  });

  it('leaves a part out when the .vue has that block', () => {
    const vue = `${SCRIPT}<template><i /></template>\n<style>i {}</style>\n`;
    const { text, regions } = assembleScreen(vue, {
      template: { file: 'Hud.html', text: '<p />' },
      style: { file: 'Hud.css', text: 'p {}' },
    });
    expect(text).toBe(vue);
    expect(regions).toEqual([]);
  });
});

describe('locateScreenLine', () => {
  it('finds the line of a part, and nothing for the .vue and the added tags', () => {
    const { regions } = assembleScreen(SCRIPT, { template: { file: 'Hud.html', text: 'a\nb\n' } });
    expect(locateScreenLine(regions, 2)).toBeUndefined();
    expect(locateScreenLine(regions, 4)).toBeUndefined();
    expect(locateScreenLine(regions, 6)).toEqual({ region: regions[0], line: 2 });
    expect(locateScreenLine(regions, 7)).toBeUndefined();
  });
});

describe('readScreenParts and screenOfPart', () => {
  it('reads the parts next to the .vue', () => {
    const vue = screen({ 'Hud.vue': SCRIPT, 'Hud.html': '<p />\n', 'Hud.global.css': 'body {}\n' });
    const assembled = readScreenParts(vue)!;
    expect(assembled.files).toEqual([join(dir!, 'Hud.html'), join(dir!, 'Hud.global.css')]);
    expect(assembled.text).toContain(
      '<template>\n<p />\n</template>\n<style>\nbody {}\n</style>\n',
    );
    expect(screenOfPart(join(dir!, 'Hud.global.css'))).toBe(vue);
    expect(screenOfPart(join(dir!, 'Hud.html'))).toBe(vue);
    expect(screenOfPart(join(dir!, 'Other.css'))).toBeUndefined();
  });

  it('gives nothing for a screen in one file', () => {
    expect(readScreenParts(screen({ 'Hud.vue': SCRIPT }))).toBeUndefined();
  });
});

describe('remapOutput', () => {
  it("moves tsc's locations in a part to the part's file and line", () => {
    const vue = screen({ 'Hud.vue': SCRIPT, 'Hud.html': '<p />\n<p>{{ cont }}</p>\n' });
    const { regions } = readScreenParts(vue)!;
    const screens = new Map([[vue, regions]]);
    expect(remapOutput(`${vue}(6,7): error TS2551: x\n${vue}(2,7): error TS1: y\n`, screens)).toBe(
      `${join(dir!, 'Hud.html')}(2,7): error TS2551: x\n${vue}(2,7): error TS1: y\n`,
    );
    const pretty = `\x1b[96m${vue}\x1b[0m:\x1b[93m6\x1b[0m:\x1b[93m7\x1b[0m - error\n\n\x1b[7m6\x1b[0m <p>{{ cont }}</p>\n`;
    expect(remapOutput(pretty, screens)).toBe(
      `\x1b[96m${join(dir!, 'Hud.html')}\x1b[0m:\x1b[93m2\x1b[0m:\x1b[93m7\x1b[0m - error\n\n\x1b[7m2\x1b[0m <p>{{ cont }}</p>\n`,
    );
  });
});

describe('screenParts', () => {
  it('builds a split screen with its template and scoped style', async () => {
    screen({
      'Hud.vue': SCRIPT,
      'Hud.html': '<p class="count">{{ count }} split-template</p>\n',
      'Hud.css': '.count { color: rgb(1, 2, 3); }\n',
      'main.ts': "import Hud from './Hud.vue';\nconsole.log(Hud);\n",
    });
    await build({
      configFile: false,
      root: dir,
      logLevel: 'silent',
      plugins: [screenParts(), vue()],
      build: {
        outDir: join(dir!, 'dist'),
        lib: { entry: join(dir!, 'main.ts'), formats: ['es'], fileName: 'main' },
        rollupOptions: { external: ['vue'] },
      },
    });
    const files = readdirSync(join(dir!, 'dist'));
    const output = files.map((file) => readFileSync(join(dir!, 'dist', file), 'utf8')).join('\n');
    expect(output).toContain('split-template');
    expect(output).toMatch(/\.count\[data-v-[0-9a-f]+\]\s*\{\s*color:\s*(rgb\(1, 2, 3\)|#010203)/);
  }, 60_000);
});

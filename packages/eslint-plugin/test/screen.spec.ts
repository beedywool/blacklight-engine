import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Linter } from 'eslint';
import { afterEach, describe, expect, it } from 'vitest';
import { screenProcessor } from '../src/screen';

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

const SCRIPT = '<script setup lang="ts">\nconst count = 1;\n</script>\n';
const TEMPLATE = '<p>{{ count }}</p>\n<b v-if="x">y</b>\n';

function screen(): string {
  const folder = mkdtempSync(join(tmpdir(), 'blacklight-eslint-screen-'));
  dir = folder;
  writeFileSync(join(folder, 'Hud.vue'), SCRIPT);
  writeFileSync(join(folder, 'Hud.html'), TEMPLATE);
  return folder;
}

const message = (line: number, fix?: [number, number]): Linter.LintMessage => ({
  ruleId: 'r',
  message: 'm',
  severity: 2,
  line,
  column: 1,
  endLine: line,
  ...(fix ? { fix: { range: fix, text: '' } } : {}),
});

describe('screenProcessor', () => {
  it('lints a template as part of its screen, at its own lines', () => {
    const folder = screen();
    const html = join(folder, 'Hud.html');
    const blocks = screenProcessor.preprocess!(TEMPLATE, html);
    expect(blocks).toEqual([
      { filename: 'screen.vue', text: `${SCRIPT}<template>\n${TEMPLATE}</template>\n` },
    ]);
    // Line 5 of the screen is the template's line 1, which starts at offset SCRIPT.length + 11.
    const start = SCRIPT.length + '<template>\n'.length;
    const messages = screenProcessor.postprocess!(
      [[message(2), message(6, [start + 20, start + 22])]],
      html,
    );
    expect(messages).toEqual([{ ...message(2, [20, 22]) }]);
  });

  it('keeps the messages of the .vue on its own lines', () => {
    const folder = screen();
    const vue = join(folder, 'Hud.vue');
    expect(screenProcessor.preprocess!(SCRIPT, vue)).toEqual([
      `${SCRIPT}<template>\n${TEMPLATE}</template>\n`,
    ]);
    expect(
      screenProcessor.postprocess!([[message(2, [30, 31]), message(5), message(6)]], vue),
    ).toEqual([message(2, [30, 31])]);
  });

  it('removes the messages of vue/comment-directive', () => {
    const folder = screen();
    const vue = join(folder, 'Other.vue');
    const directive = {
      ...message(1),
      ruleId: 'vue/comment-directive',
      messageId: 'clear',
      message: 'clear',
    };
    expect(screenProcessor.postprocess!([[directive, message(1)]], vue)).toEqual([message(1)]);
  });

  it('lints neither an .html with no screen nor a .vue in one file differently', () => {
    const folder = screen();
    expect(screenProcessor.preprocess!('<html></html>', join(folder, 'index.html'))).toEqual([]);
    const whole = `${SCRIPT}<template><i /></template>\n`;
    expect(screenProcessor.preprocess!(whole, join(folder, 'Other.vue'))).toEqual([whole]);
  });
});

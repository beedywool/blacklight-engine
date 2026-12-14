import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { Linter } from 'eslint';

// Split screens, as @blacklight/cli assembles them (packages/cli/src/screen-parts.ts: keep the two
// in step). `Pause.vue` keeps its script; `Pause.html` is its template, `Pause.css` its scoped
// style, `Pause.global.css` its unscoped style, each taken only when the .vue has no such block.
// The parts are appended to the .vue, which keeps its own lines.

type Part = 'template' | 'style' | 'global-style';
const PARTS: readonly Part[] = ['template', 'style', 'global-style'];
const SUFFIXES: Record<Part, string> = {
  template: '.html',
  style: '.css',
  'global-style': '.global.css',
};
const OPEN: Record<Part, string> = {
  template: '<template>',
  style: '<style scoped>',
  'global-style': '<style>',
};
const CLOSE: Record<Part, string> = {
  template: '</template>',
  style: '</style>',
  'global-style': '</style>',
};

interface Region {
  part: Part;
  firstLine: number;
  lines: number;
  offset: number;
  length: number;
}

function hasBlock(vue: string, part: Part): boolean {
  return part === 'template' ? /^<template[\s>]/m.test(vue) : /^<style[\s>]/m.test(vue);
}

function countLines(text: string): number {
  return text.split('\n').length - 1;
}

function assemble(
  vue: string,
  parts: Partial<Record<Part, string>>,
): { text: string; regions: Region[] } {
  let text = vue.length === 0 || vue.endsWith('\n') ? vue : `${vue}\n`;
  const regions: Region[] = [];
  for (const part of PARTS) {
    const given = parts[part];
    if (given === undefined || hasBlock(vue, part)) continue;
    const body = given.endsWith('\n') ? given : `${given}\n`;
    text += `${OPEN[part]}\n`;
    regions.push({
      part,
      firstLine: countLines(text) + 1,
      lines: countLines(body),
      offset: text.length,
      length: given.length,
    });
    text += `${body}${CLOSE[part]}\n`;
  }
  return { text, regions };
}

/** The screen a file belongs to, and which of its files it is. */
function screenOf(filename: string): { base: string; own: Part | 'vue' } | undefined {
  if (filename.endsWith('.vue')) return { base: filename.slice(0, -4), own: 'vue' };
  for (const part of ['global-style', 'template', 'style'] as const) {
    if (!filename.endsWith(SUFFIXES[part])) continue;
    const base = filename.slice(0, -SUFFIXES[part].length);
    return existsSync(`${base}.vue`) ? { base, own: part } : undefined;
  }
  return undefined;
}

/**
 * eslint-plugin-vue's processor, from the project being linted: this processor takes its place for
 * `.vue` files, so it runs it on the assembled screen. Its postprocess applies the
 * `<!-- eslint-disable -->` comments of templates and removes the messages of `vue/comment-directive`.
 */
let vueProcessor: Linter.Processor | null | undefined;
function vueProcessorOf(): Linter.Processor | null {
  if (vueProcessor !== undefined) return vueProcessor;
  try {
    const loaded = createRequire(join(process.cwd(), 'package.json'))('eslint-plugin-vue') as {
      default?: { processors?: Record<string, Linter.Processor> };
      processors?: Record<string, Linter.Processor>;
    };
    const processors = loaded.processors ?? loaded.default?.processors;
    vueProcessor = processors?.['vue'] ?? processors?.['.vue'] ?? null;
  } catch {
    vueProcessor = null;
  }
  return vueProcessor;
}

/** Messages of the whole screen, with eslint-plugin-vue's comment directives applied. */
function screenMessages(messages: Linter.LintMessage[][], filename: string): Linter.LintMessage[] {
  const vue = vueProcessorOf();
  if (vue?.postprocess) return vue.postprocess([messages.flat()], filename);
  return messages.flat().filter((message) => message.ruleId !== 'vue/comment-directive');
}

/** What postprocess needs: the regions of the assembled screen and which file is being linted. */
const pending = new Map<
  string,
  { own: Part | 'vue'; regions: Region[]; vueLines: number; vueLength: number }
>();

function shift(
  message: Linter.LintMessage,
  lineDelta: number,
  offsetDelta: number,
  range: [number, number] | undefined,
): Linter.LintMessage {
  const inRange = (fix: { range: [number, number] } | undefined) =>
    !range || !fix || (fix.range[0] >= range[0] && fix.range[1] <= range[1]);
  const move = <T extends { range: [number, number] }>(fix: T): T => ({
    ...fix,
    range: [fix.range[0] - offsetDelta, fix.range[1] - offsetDelta],
  });
  const moved: Linter.LintMessage = {
    ...message,
    line: message.line - lineDelta,
    endLine: message.endLine === undefined ? undefined : message.endLine - lineDelta,
  };
  if (message.fix) {
    if (inRange(message.fix)) moved.fix = move(message.fix);
    else delete moved.fix;
  }
  if (message.suggestions) {
    moved.suggestions = message.suggestions
      .filter((suggestion) => inRange(suggestion.fix))
      .map((suggestion) => ({ ...suggestion, fix: move(suggestion.fix) }));
  }
  return moved;
}

/**
 * Processor that lints split screens as one Vue file: the `.vue` and each of its parts is linted
 * with the others put back around it (so the template's rules see the script's names), and each
 * file only gets the messages of its own lines, at its own lines, with their fixes.
 */
export const screenProcessor: Linter.Processor = {
  meta: { name: 'blacklight/screen', version: '0.0.0' },
  supportsAutofix: true,
  preprocess(text, filename) {
    const screen = screenOf(filename);
    // A part file with no screen (an index.html) is not code to lint.
    if (!screen) return filename.endsWith('.vue') ? [text] : [];
    const vue = screen.own === 'vue' ? text : readFileSync(`${screen.base}.vue`, 'utf8');
    const parts: Partial<Record<Part, string>> = {};
    for (const part of PARTS) {
      const file = screen.base + SUFFIXES[part];
      if (screen.own === part) parts[part] = text;
      else if (existsSync(file)) parts[part] = readFileSync(file, 'utf8');
    }
    const { text: assembled, regions } = assemble(vue, parts);
    // A part the .vue does not take (it has its own block) is not a screen part: not linted.
    if (screen.own !== 'vue' && !regions.some((region) => region.part === screen.own)) return [];
    if (regions.length === 0) return [text];
    pending.set(filename, {
      own: screen.own,
      regions,
      vueLines: countLines(vue.endsWith('\n') ? vue : `${vue}\n`),
      vueLength: vue.length,
    });
    return screen.own === 'vue' ? [assembled] : [{ text: assembled, filename: 'screen.vue' }];
  },
  postprocess(messages, filename) {
    const screen = pending.get(filename);
    pending.delete(filename);
    if (!screen)
      return filename.endsWith('.vue') ? screenMessages(messages, filename) : messages.flat();
    const all = screenMessages(messages, filename);
    if (screen.own === 'vue') {
      return all
        .filter((message) => !message.line || message.line <= screen.vueLines)
        .map((message) => shift(message, 0, 0, [0, screen.vueLength]));
    }
    const region = screen.regions.find((candidate) => candidate.part === screen.own)!;
    return all
      .filter(
        (message) =>
          message.line >= region.firstLine && message.line < region.firstLine + region.lines,
      )
      .map((message) =>
        shift(message, region.firstLine - 1, region.offset, [
          region.offset,
          region.offset + region.length,
        ]),
      );
  },
};

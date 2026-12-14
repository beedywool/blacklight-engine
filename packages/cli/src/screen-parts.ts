import { existsSync, readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

/**
 * A screen split into files: `Pause.vue` keeps its `<script setup>`, its template is `Pause.html`,
 * its scoped style `Pause.css` and its unscoped style `Pause.global.css` (for teleported parts).
 * A part is only taken when the `.vue` has no block of that kind: a `.vue` with its own
 * `<template>` ignores `Pause.html`, one with any `<style>` ignores both CSS files.
 *
 * The parts are appended to the `.vue` text, which keeps its own lines where they were: a line of
 * the script is the same line in the assembled screen, and {@link locateScreenLine} turns a line of
 * a part back into a line of its file.
 */
export type ScreenPart = 'template' | 'style' | 'global-style';

/** What each part's file name ends with, after the screen's name. */
export const SCREEN_PART_SUFFIXES: Record<ScreenPart, string> = {
  template: '.html',
  style: '.css',
  'global-style': '.global.css',
};

const OPEN_TAGS: Record<ScreenPart, string> = {
  template: '<template>',
  style: '<style scoped>',
  'global-style': '<style>',
};
const CLOSE_TAGS: Record<ScreenPart, string> = {
  template: '</template>',
  style: '</style>',
  'global-style': '</style>',
};

/** Where a part sits in the assembled screen. */
export interface ScreenRegion {
  part: ScreenPart;
  /** The part's file. */
  file: string;
  /** Line of the assembled screen (from 1) that holds the part's first line. */
  firstLine: number;
  /** Number of lines of the part. */
  lines: number;
  /** Offset of the part's first character in the assembled screen. */
  offset: number;
  /** Length of the part's text. */
  length: number;
}

/** A screen put back together: the text Vue compiles and where each part went. */
export interface AssembledScreen {
  text: string;
  regions: ScreenRegion[];
  /** The part files that were read, to watch them. */
  files: string[];
}

/**
 * Appends the parts to a `.vue` text. Pure: {@link readScreenParts} reads the files.
 *
 * @example
 * ```ts
 * const screen = assembleScreen('<script setup lang="ts">const n = 1;</script>\n', {
 *   template: { file: '/game/ui/Hud.html', text: '<p>{{ n }}</p>\n' },
 * });
 * screen.text; // the script, then <template>, <p>{{ n }}</p>, </template>
 * ```
 */
export function assembleScreen(
  vue: string,
  parts: Partial<Record<ScreenPart, { file: string; text: string }>>,
): AssembledScreen {
  let text = vue.length === 0 || vue.endsWith('\n') ? vue : `${vue}\n`;
  const regions: ScreenRegion[] = [];
  const files: string[] = [];
  for (const part of ['template', 'style', 'global-style'] as const) {
    const given = parts[part];
    if (!given || hasBlock(vue, part)) continue;
    const body = given.text.endsWith('\n') ? given.text : `${given.text}\n`;
    text += `${OPEN_TAGS[part]}\n`;
    regions.push({
      part,
      file: given.file,
      firstLine: countLines(text) + 1,
      lines: countLines(body),
      offset: text.length,
      length: given.text.length,
    });
    files.push(given.file);
    text += `${body}${CLOSE_TAGS[part]}\n`;
  }
  return { text, regions, files };
}

/**
 * The part a line of the assembled screen comes from, with its line in that file; `undefined` for
 * a line of the `.vue` itself (the same line there) or of a tag the assembly added.
 */
export function locateScreenLine(
  regions: readonly ScreenRegion[],
  line: number,
): { region: ScreenRegion; line: number } | undefined {
  for (const region of regions) {
    if (line >= region.firstLine && line < region.firstLine + region.lines) {
      return { region, line: line - region.firstLine + 1 };
    }
  }
  return undefined;
}

/**
 * Reads the parts next to a `.vue` file and assembles them with `vue` (its text, read here when
 * not given). `undefined` when the screen has no part to take.
 */
export function readScreenParts(vuePath: string, vue?: string): AssembledScreen | undefined {
  const base = vuePath.slice(0, -'.vue'.length);
  const parts: Partial<Record<ScreenPart, { file: string; text: string }>> = {};
  let found = false;
  for (const part of ['template', 'style', 'global-style'] as const) {
    const file = base + SCREEN_PART_SUFFIXES[part];
    if (!existsSync(file)) continue;
    parts[part] = { file, text: readFileSync(file, 'utf8') };
    found = true;
  }
  if (!found) return undefined;
  const screen = assembleScreen(vue ?? readFileSync(vuePath, 'utf8'), parts);
  return screen.regions.length > 0 ? screen : undefined;
}

/** The `.vue` a part file belongs to, if that file is named like a part and the `.vue` exists. */
export function screenOfPart(file: string): string | undefined {
  // `.global.css` first: it also ends with `.css`.
  for (const part of ['global-style', 'template', 'style'] as const) {
    const suffix = SCREEN_PART_SUFFIXES[part];
    if (!file.endsWith(suffix)) continue;
    const vue = `${file.slice(0, -suffix.length)}.vue`;
    return existsSync(vue) ? vue : undefined;
  }
  return undefined;
}

function hasBlock(vue: string, part: ScreenPart): boolean {
  return part === 'template' ? /^<template[\s>]/m.test(vue) : /^<style[\s>]/m.test(vue);
}

function countLines(text: string): number {
  let lines = 0;
  for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) lines++;
  return lines;
}

/**
 * Vite plugin that puts split screens back together before Vue compiles them (see
 * {@link ScreenPart}). An edit to a part updates the screen as an edit to its `.vue` would: Vue's
 * hot reload re-renders the template or swaps the style. {@link createViteConfig} includes it.
 *
 * @example
 * ```ts
 * import vue from '@vitejs/plugin-vue';
 * import { screenParts } from '@blacklight/cli/vite';
 *
 * export default { plugins: [screenParts(), vue()] };
 * ```
 */
export function screenParts(): Plugin {
  return {
    name: 'blacklight:screen-parts',
    enforce: 'pre',
    transform(code, id) {
      if (!id.endsWith('.vue')) return undefined;
      const screen = readScreenParts(id, code);
      if (!screen) return undefined;
      for (const file of screen.files) this.addWatchFile(file);
      return { code: screen.text, map: null };
    },
    async handleHotUpdate(context) {
      if (context.file.endsWith('.vue')) {
        // Vue's plugin compares the new text with the last one: show it the assembled screen.
        const read = context.read;
        context.read = async () => {
          const code = await read();
          return readScreenParts(context.file, code)?.text ?? code;
        };
        return undefined;
      }
      const vue = screenOfPart(context.file);
      if (!vue) return undefined;
      const modules = [...(context.server.moduleGraph.getModulesByFile(vue) ?? [])];
      if (modules.length === 0) return undefined;
      // Compile the screen again before its style modules are asked for: they read the parsed
      // screen Vue's plugin keeps from the last compilation.
      for (const module of modules) context.server.moduleGraph.invalidateModule(module);
      const main = modules.find((module) => !module.url.includes('?'));
      if (main) await context.server.transformRequest(main.url);
      return modules;
    },
  };
}

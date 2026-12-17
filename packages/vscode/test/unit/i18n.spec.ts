// @vitest-environment happy-dom
// Localization in the extension (LOC-03): what the editors read from the project, and the table page.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assetReport } from '../../src/core/assets';
import {
  editTranslation,
  fallbackLanguage,
  keyAt,
  messageText,
  readLocales,
  translationTable,
  typedKey,
} from '../../src/core/i18n';

let root: string;
const file = (path: string, content: string) => {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), content);
};
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'blacklight-vsc-i18n-'));
  file(
    'game.config.ts',
    `export default defineConfig({ locales: { default: 'en', fallback: 'en' } });`,
  );
  file(
    'locales/en.json',
    '{\n  "menu": { "start": "Start", "quit": "Quit" },\n  "coins": { "one": "{count} coin", "other": "{count} coins" },\n  "old": "Old"\n}\n',
  );
  file(
    'locales/ar.json',
    '{\n  "menu": { "start": "ابدأ" },\n  "coins": { "other": "{count}" }\n}\n',
  );
  file(
    'ui/Menu.vue',
    `<template>{{ $t('menu.start') }} {{ $t('menu.quit') }} {{ $t('coins') }}</template>`,
  );
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('translation keys in the editor (LOC-03)', () => {
  it('knows when a key is being typed', () => {
    for (const [before, typed] of [
      ["{{ t('menu.st", 'menu.st'],
      [`<b :label="$t('`, ''],
      ['this.i18n.t(`a.', 'a.'],
      ["useI18n().has('x", 'x'],
      ["this.spawn(LocalizedText, {\n  x: 4,\n  key: 'sign", 'sign'],
    ] as const)
      expect(typedKey(before), before).toBe(typed);
    for (const before of ["format('a", "list.at('a", "t('a', { name: 'b", "{ key: 'a", "t('a')"])
      expect(typedKey(before), before).toBeUndefined();
  });

  it('finds the key under the cursor and its text in each language', () => {
    const source = `<template>{{ $t('menu.quit') }}</template>`;
    const at = source.indexOf('quit');
    expect(keyAt(source, 'A.vue', at)).toEqual({ key: 'menu.quit', start: at - 5, end: at + 4 });
    expect(keyAt(source, 'A.vue', 3)).toBeUndefined();
    const [ar, en] = readLocales(root);
    expect(messageText(en!, 'coins')).toBe('one: {count} coin · other: {count} coins');
    expect(messageText(ar!, 'menu.quit')).toBeUndefined();
  });

  it('reads the fallback language without running the configuration', () => {
    expect(fallbackLanguage(root)).toBe('en');
    expect(fallbackLanguage(root, () => `locales: {\n  fallback: "ja",\n}`)).toBe('ja');
  });

  it('counts the fonts of a language as used', () => {
    file('locales/fonts/ar/body.woff2', 'x');
    const font = assetReport(root).assets.find((a) => a.kind === 'font')!;
    expect(font).toMatchObject({ used: true, usedBy: 'fonts of a language load with it (ar)' });
  });
});

describe('translation table data (LOC-03)', () => {
  it('puts the languages side by side with their problems', () => {
    const table = translationTable(root);
    expect(table.languages.map((l) => [l.tag, l.name, l.missing])).toEqual([
      ['en', 'English', 0],
      ['ar', 'Arabic', 2],
    ]);
    expect(table.languages[1]!.forms).toEqual(['zero', 'one', 'two', 'few', 'many', 'other']);
    const row = (key: string) => table.rows.find((r) => r.key === key)!;
    expect(row('menu.start')).toMatchObject({
      used: 'yes',
      cells: { ar: { text: 'ابدأ', problems: [] } },
    });
    expect(row('menu.quit').cells.ar!.problems[0]).toContain('"menu.quit" is missing');
    expect(row('coins').cells.ar!.problems[0]).toContain('lacks the plural forms "zero"');
    expect(row('old').used).toBe('no');
  });

  it('shows the text of unsaved editors', () => {
    const table = translationTable(root, (path) =>
      path.endsWith('ar.json') ? '{ "menu": { "start": "جديد", ' : undefined,
    );
    expect(table.languages[1]).toMatchObject({ error: expect.stringContaining('the file ends') });
  });

  it('writes one field: a text, a plural form in its place, or nothing for an emptied one', () => {
    const source = '{\n  "a": "x",\n  "n": { "other": "n" }\n}\n';
    file('locales/ar.json', source);
    const locale = readLocales(root).find((l) => l.lang === 'ar')!;
    const edit = (change: Parameters<typeof editTranslation>[2]) =>
      editTranslation(source, locale, change);
    expect(edit({ key: 'a', value: 'y' })).toBe(source.replace('"x"', '"y"'));
    expect(edit({ key: 'n', form: 'two', value: '2' })).toBe(
      source.replace('{ "other": "n" }', '{ "two": "2", "other": "n" }'),
    );
    expect(JSON.parse(edit({ key: 'a', value: '' }))).toEqual({ n: { other: 'n' } });
    expect(JSON.parse(edit({ key: 'n', form: 'other', value: '' }))).toEqual({ a: 'x' });
    expect(JSON.parse(edit({ key: 'm', form: 'few', value: '3' }))).toMatchObject({
      m: { few: '3' },
    });
  });
});

describe('translation table page (LOC-03)', () => {
  let posted: Record<string, unknown>[];
  const listeners: EventListener[] = [];
  const add = window.addEventListener.bind(window);
  beforeEach(() => {
    vi.resetModules();
    posted = [];
    document.body.innerHTML = '<div id="app"></div>';
    window.addEventListener = ((type: string, listener: EventListener, options?: boolean) => {
      if (type === 'message') listeners.push(listener);
      add(type, listener, options);
    }) as typeof window.addEventListener;
    (globalThis as unknown as { acquireVsCodeApi: () => unknown }).acquireVsCodeApi = () => ({
      postMessage: (message: Record<string, unknown>) => posted.push(message),
      getState: () => undefined,
      setState: () => {},
    });
  });
  afterEach(() => {
    for (const listener of listeners.splice(0)) window.removeEventListener('message', listener);
    window.addEventListener = add;
  });
  const push = (state: unknown) =>
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'state', state } }));
  const open = async (state: unknown) => {
    await import('../../webview/translations');
    push(state);
    return document.getElementById('app')!;
  };
  const area = (key: string) =>
    document.querySelector<HTMLTextAreaElement>(`textarea[data-key="${key}"]`)!;
  const keys = () => [...document.querySelectorAll('.tr-key code')].map((e) => e.textContent);
  const button = (text: string) =>
    [...document.querySelectorAll('button')].find((b) => b.textContent === text)!;

  it('shows each language, marks what is missing and posts edits', async () => {
    const app = await open(translationTable(root));
    expect(app.textContent).toContain('4 keys · 2 languages · 2 missing');
    expect(app.querySelectorAll('select, details, input[type="checkbox"], [title]')).toHaveLength(
      0,
    );
    expect(area('menu.start|en|').value).toBe('Start');
    const missing = area('menu.quit|ar|');
    expect(missing.closest('.tf')!.classList.contains('invalid')).toBe(true);
    expect(missing.placeholder).toBe('Quit');
    expect(missing.getAttribute('aria-label')).toBe('menu.quit, Arabic');
    missing.value = 'خروج';
    missing.dispatchEvent(new Event('change'));
    expect(posted.at(-1)).toEqual({ type: 'set', key: 'menu.quit', language: 'ar', value: 'خروج' });
    // Arabic offers the six forms it uses, the ones it lacks marked.
    const few = area('coins|ar|few');
    few.value = '٣';
    few.dispatchEvent(new Event('change'));
    expect(posted.at(-1)).toMatchObject({ key: 'coins', language: 'ar', form: 'few' });
    expect(app.querySelector('.chip.tone-warn')!.textContent).toBe('Unused');
  });

  it('filters by text, by problem and by language', async () => {
    await open(translationTable(root));
    const search = document.querySelector<HTMLInputElement>('[data-key="filter"]')!;
    search.value = 'quit';
    search.dispatchEvent(new Event('input'));
    expect(keys()).toEqual(['menu.quit']);
    push({ ...translationTable(root), filter: { key: '', id: 1 } });
    document.querySelector<HTMLElement>('[data-key="problems"]')!.click();
    expect(keys()).toEqual(['menu.quit', 'coins', 'old']);
    push({ ...translationTable(root), filter: { key: 'menu.start', id: 2 } });
    expect(keys()).toEqual(['menu.start']);
  });

  it('keeps what is being typed when a new state arrives', async () => {
    await open(translationTable(root));
    const field = area('menu.start|ar|');
    field.focus();
    field.value = 'unfinished';
    push(translationTable(root));
    expect(area('menu.start|ar|')).not.toBe(field);
    expect(area('menu.start|ar|').value).toBe('unfinished');
    expect(document.activeElement).toBe(area('menu.start|ar|'));
  });

  it('adds a key, and says when there is no language yet', async () => {
    await open(translationTable(root));
    button('New key').click();
    const input = document.querySelector<HTMLInputElement>('[data-key="new-key"]')!;
    input.value = 'shop.sign';
    input.dispatchEvent(new Event('input'));
    document.querySelector<HTMLElement>('[data-key="new-plural"]')!.click();
    button('Add').click();
    expect(posted.at(-1)).toEqual({ type: 'add', key: 'shop.sign', plural: true });
    push({ languages: [], rows: [], fallback: 'en' });
    expect(document.getElementById('app')!.textContent).toContain('No languages yet');
  });
});

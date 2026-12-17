import type { Game } from '@blacklight/core';
import { Container, Text as PixiText } from 'pixi.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fontFolderOf, localeFontFolder } from '../src/locale-font-set';
import { redrawTexts } from '../src/locale-fonts';
import { LocalizedText } from '../src/localized-text';
import { installUi } from './helpers';

const files = {
  'locales/en.json': {
    sign: 'Inn of {name}',
    coins: { one: '{count} coin', other: '{count} coins' },
  },
  'locales/ja.json': { sign: '{name}の宿', coins: { other: 'コイン{count}枚' } },
};

/** Puts a text in a game the way a scene does: properties first, then the game, then create(). */
function spawn(game: Game, props: Partial<LocalizedText>, restored = false): LocalizedText {
  const text = Object.assign(new LocalizedText(), props);
  text.game = game;
  if (restored) text.onRestore();
  else text.create();
  return text;
}

describe('LocalizedText (LOC-01)', () => {
  it('gives tall scripts room in the texture, unless the style has its own padding', async () => {
    const arabic = { 'locales/en.json': { a: 'Inn' }, 'locales/ar.json': { a: 'نُزُل' } };
    const { game, runtime } = installUi(arabic, { locale: 'en' });
    await runtime.ready;
    const sign = spawn(game, { key: 'a', style: { fontSize: 40 } } as Partial<LocalizedText>);
    const own = spawn(game, { key: 'a', style: { padding: 3 } } as Partial<LocalizedText>);
    expect(sign.style.padding).toBe(0);
    await runtime.i18n.setLocale('ar');
    expect([sign.style.padding, own.style.padding]).toEqual([20, 3]);
    await runtime.i18n.setLocale('en');
    expect([sign.style.padding, own.style.padding]).toEqual([0, 3]);
  });

  it('shows a key with its values and follows the language', async () => {
    const { game, runtime } = installUi(files);
    await runtime.ready;
    await runtime.i18n.setLocale('en');
    const sign = spawn(game, { key: 'sign', values: { name: 'Mira' } });
    expect(sign.text).toBe('Inn of Mira');
    await runtime.i18n.setLocale('ja');
    expect(sign.text).toBe('Miraの宿');
    sign.key = 'coins';
    sign.values = { count: 1200 };
    expect(sign.text).toBe('コイン1,200枚');
    await runtime.i18n.setLocale('en');
    expect(sign.text).toBe('1,200 coins');
    sign.values = { count: 1 };
    expect(sign.text).toBe('1 coin');
  });

  it('stops following once destroyed, and leaves a text without key alone', async () => {
    const { game, runtime } = installUi(files);
    await runtime.ready;
    await runtime.i18n.setLocale('en');
    const plain = spawn(game, { text: 'v1.0' });
    const sign = spawn(game, { key: 'sign', values: { name: 'A' } });
    sign.disposables.dispose();
    await runtime.i18n.setLocale('ja');
    expect(plain.text).toBe('v1.0');
    expect(sign.text).toBe('Inn of A');
  });

  it('snapshots hold the key, the same in every language, and restore in the current one', async () => {
    const { game, runtime } = installUi(files);
    await runtime.ready;
    await runtime.i18n.setLocale('en');
    const sign = spawn(game, { key: 'sign', values: { name: 'A' } });
    const english = sign.snapshotState();
    await runtime.i18n.setLocale('ja');
    expect(sign.snapshotState()).toEqual(english);
    expect(JSON.stringify(english)).not.toContain('Inn');
    // Nothing of the engine's is saved a second time as a field of the game.
    expect(
      Object.keys(sign).filter((k) => !sign.engineKeys.has(k) && k.startsWith('message')),
    ).toEqual([]);

    const copy = spawn(game, {}, true);
    copy.restoreState(english);
    expect(copy.text).toBe('Aの宿');
    await runtime.i18n.setLocale('en');
    expect(copy.text).toBe('Inn of A');
    sign.values = { name: 'B' };
    sign.restoreState(english);
    expect(sign.text).toBe('Inn of A');
  });
});

describe('fonts per language (LOC-04)', () => {
  it('picks the folder of the exact tag, then the base language, then default', () => {
    const folders = ['default', 'ja+ko', 'pt', 'pt-BR'];
    expect(fontFolderOf('pt-BR', folders)).toBe('pt-BR');
    expect(fontFolderOf('pt-PT', folders)).toBe('pt');
    expect(fontFolderOf('ko-KR', folders)).toBe('ja+ko');
    expect(fontFolderOf('fr', folders)).toBe('default');
    expect(fontFolderOf('fr', ['ja'])).toBeUndefined();
    expect(localeFontFolder('locales/fonts/ja/bold/title.woff2')).toBe('ja');
    expect(localeFontFolder('locales/fonts/title.woff2')).toBeUndefined();
    expect(localeFontFolder('assets/fonts/ja/title.woff2')).toBeUndefined();
  });

  const fonts = {
    'locales/fonts/ja/title.woff2': '',
    'locales/fonts/default/title.woff2': '',
    'locales/fonts/default/body.woff2': '',
  };
  const all = { ...files, 'locales/fr.json': {}, ...fonts };
  let registered: Set<{ family: string; source: string }>;
  let slow: ((source: string) => Promise<void>) | undefined;
  beforeEach(() => {
    registered = new Set();
    slow = undefined;
    vi.stubGlobal(
      'FontFace',
      class {
        constructor(
          readonly family: string,
          readonly source: string,
        ) {}
        load() {
          return slow?.(this.source) ?? Promise.resolve();
        }
      },
    );
    Object.defineProperty(document, 'fonts', { value: registered, configurable: true });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document, 'fonts');
  });
  const shown = () => [...registered].map((f) => `${f.family} ${f.source}`).sort();

  it('replaces the fonts with the language and keeps those both share', async () => {
    const { runtime } = installUi(all, { locale: 'en' });
    await runtime.ready;
    expect(shown()).toEqual([
      'body url("/locales/fonts/default/body.woff2")',
      'title url("/locales/fonts/default/title.woff2")',
    ]);
    const before = [...registered];
    await runtime.i18n.setLocale('fr');
    expect([...registered]).toEqual(before);
    await runtime.i18n.setLocale('ja');
    expect(shown()).toEqual(['title url("/locales/fonts/ja/title.woff2")']);
  });

  it('switches language even when a font fails to load', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { runtime } = installUi(all, { locale: 'en' });
    await runtime.ready;
    slow = () => Promise.reject(new Error('404'));
    await runtime.i18n.setLocale('ja');
    expect(runtime.i18n.locale.value).toBe('ja');
    expect(error.mock.calls[0]![0]).toContain('locales/fonts/ja/title.woff2: 404');
    error.mockRestore();
  });

  it('the latest of two switches wins, whichever loads first', async () => {
    const { runtime } = installUi(all, { locale: 'en' });
    await runtime.ready;
    let finish!: () => void;
    slow = (source) =>
      source.includes('/ja/') ? new Promise((r) => (finish = r)) : Promise.resolve();
    const first = runtime.i18n.setLocale('ja');
    const second = runtime.i18n.setLocale('fr');
    await second;
    finish();
    await first;
    expect(runtime.i18n.locale.value).toBe('fr');
    expect(shown()).toHaveLength(2);
  });

  it('draws every text again after a font changed', () => {
    const root = new Container();
    const text = new PixiText({ text: 'OK' });
    root.addChild(new Container()).addChild(text);
    const before = text.style.styleKey;
    redrawTexts(root);
    expect(text.style.styleKey).not.toBe(before);
  });
});

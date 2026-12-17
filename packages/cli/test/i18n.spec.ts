import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { cac } from 'cac';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatI18n, registerI18nCommand, runI18nCheck } from '../src/commands/i18n';
import { collectCharacters, fontLanguages, fontSubsetting } from '../src/fonts';
import { checkI18n, type I18nReport } from '../src/i18n/check';
import { compareInk, inkStructure } from '../src/i18n/ink-structure';
import { parseJson, positionOf, readLocale, setMessage } from '../src/i18n/locale-file';
import { scanSource } from '../src/i18n/usage';

let root: string;
const file = (path: string, content: string | Buffer | object) => {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(
    join(root, path),
    typeof content === 'string' || Buffer.isBuffer(content)
      ? content
      : JSON.stringify(content, null, 2),
  );
};
/** `file:line rule severity key` of every issue. */
const rows = (report: I18nReport) =>
  report.issues.map((i) =>
    [`${i.file}:${i.line}`, i.rule, i.severity, i.key].filter(Boolean).join(' '),
  );
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'blacklight-i18n-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  process.exitCode = undefined;
});

describe('locale files (LOC-02, LOC-03)', () => {
  it('reads keys with their place, plural forms as one message', () => {
    const source =
      '{\n  "menu": { "start": "Go" },\n  "coins": { "one": "{count} coin", "other": "{count} coins" },\n  "menu.flat": "x"\n}\n';
    const locale = readLocale('en', 'locales/en.json', source);
    expect([...locale.messages.keys()]).toEqual(['menu.start', 'coins', 'menu.flat']);
    expect(positionOf(source, locale.messages.get('coins')!.keyStart)).toEqual({
      line: 3,
      column: 3,
    });
    expect(locale.messages.get('coins')!.forms).toEqual({
      one: '{count} coin',
      other: '{count} coins',
    });
  });

  it('agrees with JSON.parse on what is valid', () => {
    for (const good of ['{}', '{"a":[1,-2.5e3,true,null,"\\u00e9"]}', ' {"a":{"b":[]}} '])
      expect(() => parseJson(good)).not.toThrow();
    for (const bad of ['', '{', '{"a":1,}', "{'a':1}", '{"a" 1}', '{"a":01}', '{"a":"x}', '{} x']) {
      expect(() => JSON.parse(bad), bad).toThrow();
      expect(() => parseJson(bad), bad).toThrow();
    }
  });

  it('changes one message and leaves the rest of the file as it was', () => {
    const source =
      '{\n  "menu": {\n    "start": "Go",\n    "quit": "Quit"\n  },\n  "coins": { "one": "1", "other": "n" }\n}\n';
    expect(setMessage(source, 'menu.start', 'Play "now"')).toBe(
      source.replace('"Go"', '"Play \\"now\\""'),
    );
    expect(setMessage(source, 'menu.load', 'Load')).toBe(
      source.replace('"Quit"\n', '"Quit",\n    "load": "Load"\n'),
    );
    expect(setMessage(source, 'coins', { one: 'a', other: 'b' })).toBe(
      source.replace('{ "one": "1", "other": "n" }', '{ "one": "a", "other": "b" }'),
    );
    expect(setMessage(source, 'menu.quit', undefined)).toBe(
      source.replace(',\n    "quit": "Quit"', ''),
    );
    expect(setMessage(source, 'menu.start', undefined)).toBe(
      source.replace('"start": "Go",\n    ', ''),
    );
    const added = setMessage(source, 'shop.sign.open', 'Open');
    expect(JSON.parse(added)).toEqual({
      ...(JSON.parse(source) as object),
      shop: { sign: { open: 'Open' } },
    });
    expect(setMessage('', 'a.b', 'x')).toBe('{\n  "a": {\n    "b": "x"\n  }\n}\n');
    expect(() => setMessage(source, 'menu.start.now', 'x')).toThrow(/"menu.start" is a message/);
    expect(() => setMessage(source, 'menu..x', 'x')).toThrow(/is not a key/);
  });
});

describe('keys in code (LOC-02)', () => {
  const found = (source: string, path = 'a.ts') =>
    scanSource(source, path).usages.map((u) =>
      u.pattern ? `${u.pattern.prefix}*${u.pattern.suffix}` : u.key,
    );

  it('finds t, $t, i18n.t and LocalizedText keys, not other functions called t', () => {
    expect(
      found(`import { t } from '@blacklight/ui';
        t('a.b'); t("c", { n: 1 }); i18n.has('d'); useI18n().t(\`e\`);
        // t('comment')
        /* t('block') */
        const url = 'https://x'; t('after.url');
        this.spawn(LocalizedText, { x: f(1, 2), key: 'sign', values: { key: 'no' } });
        list.at('no'); format.t('no');`),
    ).toEqual(['a.b', 'c', 'd', 'e', 'after.url', 'sign']);
    expect(found("const t = i / 2; t('no');")).toEqual([]);
    expect(found("import { t as tr } from '@blacklight/ui'; tr('yes'); t('no');")).toEqual(['yes']);
    expect(
      found(
        `<script setup>import { t } from '@blacklight/ui';</script><template><!-- {{ t('no') }} --><a href="https://x">{{ $t('a') }}</a><b :label="t('b')" /></template>`,
        'A.vue',
      ),
    ).toEqual(['a', 'b']);
  });

  it('follows ternaries and keeps what is written of keys built at run time', () => {
    expect(
      found(
        `$t(open ? 'door.open' : 'door.shut'); $t(\`item.\${id}.name\`); $t('skill.' + id); $t(label); $t(a?.b ?? c); $t('x' as Key)`,
      ),
    ).toEqual(['door.open', 'door.shut', 'item.*.name', 'skill.*', '*', '*', 'x']);
  });
});

describe('blacklight i18n check (LOC-02)', () => {
  it('passes a complete game', () => {
    file('locales/en.json', {
      menu: { start: 'Start' },
      coins: { one: '{count} coin', other: '{count} coins' },
      hello: 'Hi {name}',
    });
    file('locales/ja.json', {
      menu: { start: 'はじめる' },
      coins: 'コイン{count}枚',
      hello: '{name}さん',
    });
    file(
      'ui/Menu.vue',
      `<template>{{ $t('menu.start') }}{{ $t('coins', { count }) }}{{ $t('hello') }}</template>`,
    );
    const report = checkI18n(root);
    expect(report.issues).toEqual([]);
    expect(report).toMatchObject({ languages: ['en', 'ja'], fallback: 'en', keys: 3 });
  });

  it('reports missing, unknown and mismatched keys with file and line', () => {
    file(
      'locales/en.json',
      '{\n  "menu": {\n    "start": "Start",\n    "quit": "Quit"\n  },\n  "hello": "Hi {name}",\n  "coins": { "one": "{count} coin", "other": "{count} coins" }\n}',
    );
    file(
      'locales/pl.json',
      '{\n  "menu": {\n    "start": "Graj"\n  },\n  "hello": "Cześć {nmae}",\n  "coins": { "one": "{count} moneta", "other": "{count} monet" }\n}',
    );
    file(
      'locales/fr.json',
      '{\n  "menu": {\n    "start": 3,\n    "quit": ""\n  },\n  "hello": "Salut {name}",\n  "coins": "{count} pièces"\n}',
    );
    file(
      'scenes/a/a.scene.ts',
      `import { t } from '@blacklight/ui';\n\nt('menu.strat'); t('menu.start'); t('menu.quit'); t('hello'); t('coins');\n`,
    );
    const report = checkI18n(root);
    expect(rows(report)).toEqual([
      'locales/fr.json:3 invalid-message error menu.start',
      'locales/fr.json:4 empty-message warning menu.quit',
      'locales/fr.json:7 plural-forms error coins',
      'locales/pl.json:2 missing-key error menu.quit',
      'locales/pl.json:5 parameters error hello',
      'locales/pl.json:6 plural-forms error coins',
      'scenes/a/a.scene.ts:3 unknown-key error menu.strat',
    ]);
    const message = (key: string, lang: string) =>
      report.issues.find((i) => i.key === key && i.language === lang)!.message;
    expect(message('hello', 'pl')).toContain('does not use {name} and uses {nmae}, unknown');
    expect(message('coins', 'pl')).toContain('"few" (2, 3, 4…), "many" (0, 5, 6…)');
    expect(message('menu.quit', 'pl')).toContain('locales/en.json:4');
    expect(report.issues.at(-1)).toMatchObject({ column: 4, length: 10 });
  });

  it('needs "other", and tells plural forms from a group with the same names', () => {
    file('locales/en.json', {
      lives: { one: '1 life', other: '{count} lives' },
      n: { one: 'One', two: 'Two' },
    });
    file('locales/de.json', { lives: { one: '1 Leben' }, n: { one: 'Eins', two: 'Zwei' } });
    file('ui/a.ts', `const keys = ['lives', 'n.one', 'n.two'];`);
    const report = checkI18n(root);
    expect(rows(report)).toEqual(['locales/de.json:2 plural-forms error lives']);
    expect(report.issues[0]!.message).toContain('no "other" form');
  });

  it('accepts exact counts in place of a form, and warns about forms a language never uses', () => {
    file('locales/en.json', {
      a: { '=1': 'one', other: 'n' },
      b: { one: '1', few: 'f', other: 'n' },
    });
    file('ui/a.ts', `const keys = ['a', 'b'];`);
    expect(rows(checkI18n(root))).toEqual(['locales/en.json:6 plural-forms warning b']);
  });

  it('reports syntax errors and repeated keys without calling every key missing', () => {
    file('locales/en.json', '{\n  "a": "1",\n  "a": "2"\n}');
    file('locales/ja.json', '{\n  "a": "1",\n}');
    file('ui/a.ts', `const keys = ['a'];`);
    expect(rows(checkI18n(root))).toEqual([
      'locales/en.json:3 duplicate-key error a',
      'locales/ja.json:3 json-syntax error',
    ]);
  });

  it('knows the keys of the RPG kit, and reads the scripts of data/', () => {
    file('data/scripts.ts', "export const orla = ({ say }: Context) => say('orla.hello');");
    file('locales/en.json', {
      orla: { hello: 'Hello.' },
      rpg: { items: { rope: { name: 'Rope' } } },
    });
    file('locales/fr.json', {
      orla: { hello: 'Bonjour.' },
      rpg: { items: { rope: { name: 'Corde' } }, kit: { buy: 'Acheter' } },
    });
    // The words of the kit have their English built in; the names of a game do not.
    expect(rows(checkI18n(root))).toEqual([]);
    file('locales/en.json', { orla: { hello: 'Hello.' } });
    expect(rows(checkI18n(root))).toEqual([
      'locales/en.json:1 missing-key error rpg.items.rope.name',
    ]);
  });

  it('is certain of an unused key only when no key is built at run time', () => {
    file('locales/en.json', {
      used: 'x',
      listed: 'x',
      item: { sword: 'x' },
      old: 'x',
      bl: { common: { back: 'B' } },
    });
    file(
      'objects/a/a.object.ts',
      `const items = [{ label: 'listed' }]; $t('used'); $t(\`item.\${id}\`);`,
    );
    expect(rows(checkI18n(root))).toEqual(['locales/en.json:7 unused-key warning old']);
    file('ui/b.ts', `\n$t(item.label);`);
    const report = checkI18n(root);
    expect(rows(report)).toEqual(['locales/en.json:7 possibly-unused-key info old']);
    expect(report.dynamic).toContainEqual({ file: 'ui/b.ts', line: 2, pattern: '…' });
    expect(formatI18n(report)).toContain('ui/b.ts:2  …');
  });

  it("leaves out the engine's own texts, whose English is built in", () => {
    file('locales/en.json', {});
    file('locales/ja.json', { bl: { common: { back: '戻る' } } });
    file('locales/fr.json', {});
    expect(rows(checkI18n(root))).toEqual(['locales/fr.json:1 missing-key error bl.common.back']);
  });

  it('reports fonts no language loads and families defined twice', () => {
    file('locales/en.json', {});
    file('locales/zh-TW.json', {});
    for (const path of [
      'assets/fonts/body.woff2',
      'locales/fonts/zh+ko/body.woff2',
      'locales/fonts/default/title.woff2',
      'locales/fonts/loose.woff2',
    ])
      file(path, 'x');
    expect(rows(checkI18n(root))).toEqual([
      'locales/fonts/loose.woff2:1 font-folder error',
      'locales/fonts/zh+ko/body.woff2:1 font-family error',
      'locales/fonts/zh+ko/body.woff2:1 font-folder warning',
    ]);
  });
});

describe('Ink stories between languages (LOC-02)', () => {
  const en = `INCLUDE chapter.ink
VAR trust = 0
VAR name = "Aoi"
-> start
=== start ===
Hello. // * not a choice
* [Yes] -> END
+ {trust > 1} [Again] -> start
* (leave) [Leave] -> chapter.one
`;
  const chapter = '=== chapter ===\n= one\n- (top) Text\n* [Go] -> END\n';
  const ja = (text: string) => text.replace('Hello.', 'やあ。').replace('Aoi', '葵');

  it('accepts the same structure with other words', () => {
    file('locales/en.json', {});
    file('locales/ja.json', {});
    file('stories/en/main.ink', en);
    file('stories/en/chapter.ink', chapter);
    file('stories/ja/main.ink', ja(en));
    file('stories/ja/chapter.ink', chapter);
    const report = checkI18n(root);
    expect(report.issues).toEqual([]);
    expect(report.stories).toEqual(['main.ink']);
  });

  it('reports knots, stitches, choices, labels and variables that differ', () => {
    file('locales/en.json', {});
    file('locales/ja.json', {});
    file('stories/en/main.ink', en);
    file('stories/en/chapter.ink', chapter);
    file('stories/en/bonus.ink', 'Bonus');
    file(
      'stories/ja/main.ink',
      ja(en)
        .replace('VAR trust = 0', 'VAR trust = "0"\nVAR extra = 1')
        .replace('+ {trust > 1}', '*')
        .replace('* (leave)', '*'),
    );
    file(
      'stories/ja/chapter.ink',
      '=== chapter ===\n= one\n- (top) Text\n* [Go] -> END\n* [No] -> END\n= two\n-> END\n=== more ===\n-> END\n',
    );
    const report = checkI18n(root);
    expect(rows(report)).toEqual([
      'stories/en/bonus.ink:1 ink-story error',
      'stories/ja/chapter.ink:4 ink-choice error',
      'stories/ja/chapter.ink:6 ink-stitch error',
      'stories/ja/chapter.ink:8 ink-knot error',
      'stories/ja/main.ink:2 ink-variable error',
      'stories/ja/main.ink:3 ink-variable error',
      'stories/ja/main.ink:6 ink-label error',
      'stories/ja/main.ink:9 ink-choice error',
    ]);
    expect(report.issues.map((i) => i.message).join('\n')).toContain(
      'Choice 2 of the knot "start" is an unconditional level 1 "*" choice, a conditional level 1 "+" choice in stories/en/main.ink:8.',
    );
  });

  it('reports a missing knot once, not its stitches', () => {
    const read = (text: string) => inkStructure('a.ink', (p) => (p === 'a.ink' ? text : undefined));
    const all = compareInk(read('=== k ===\n= s\nx\n=== j ===\ny'), read('=== j ===\ny'));
    expect(all.map((d) => d.message)).toEqual(['The knot "k" is missing (a.ink:1).']);
  });

  it('reads the visual-novel template as consistent, and its real Ink compiles', async () => {
    const report = await runI18nCheck(
      resolve(import.meta.dirname, '../../../templates/visual-novel'),
    );
    expect(report.languages).toEqual(['ar', 'en', 'ja']);
    expect(report.stories).toEqual(['main.ink']);
    expect(report.issues.filter((i) => i.severity === 'error')).toEqual([]);
  });
});

describe('the command (LOC-02)', () => {
  const run = async (...args: string[]) => {
    const printed: string[] = [];
    const log = vi
      .spyOn(console, 'log')
      .mockImplementation((text: string) => void printed.push(text));
    try {
      const cli = cac('blacklight');
      registerI18nCommand(cli);
      cli.parse(['node', 'blacklight', 'i18n', ...args], { run: false });
      await cli.runMatchedCommand();
    } finally {
      log.mockRestore();
    }
    return printed.join('\n');
  };

  it('exits with 1 on errors only, and prints JSON', async () => {
    file('locales/en.json', { a: 'x' });
    expect(await run('check', root)).toContain(
      'locales/en.json:2  warning  "a" is not used by the code.  (unused-key)',
    );
    expect(process.exitCode).toBeUndefined();
    file('locales/ja.json', {});
    expect(await run('check', root)).toContain('1 error, 1 warning, 0 to look at.');
    expect(process.exitCode).toBe(1);
    const json = JSON.parse(await run('check', root, '--json')) as I18nReport;
    expect(json.issues[1]).toMatchObject({
      file: 'locales/ja.json',
      line: 1,
      rule: 'missing-key',
      key: 'a',
      language: 'ja',
    });
    await expect(run('chekc', root)).rejects.toThrow(/Use `blacklight i18n check`/);
  });

  it('reports Ink syntax errors with their line', async () => {
    file('locales/en.json', {});
    file('stories/en/main.ink', 'Hello\n* [Unclosed\n');
    const report = await runI18nCheck(root);
    expect(rows(report)).toEqual(['stories/en/main.ink:2 ink-syntax error']);
  });
});

describe('font subsets per language (LOC-04)', () => {
  beforeEach(() => {
    file('locales/en.json', { a: 'Start Ω' });
    file('locales/ja.json', { a: '夜' });
    file('locales/zh-TW.json', { a: '龍' });
    file('locales/ar.json', { a: 'مرحبا' });
    file('stories/ja/main.ink', '街');
    file('assets/video/intro-ja.vtt', 'WEBVTT\n\n雨');
    file('ui/Title.vue', '<template>★</template>');
  });

  it('keeps the text of the given languages and what every language shows', () => {
    const ja = collectCharacters(root, ['ja', 'en']);
    for (const c of '夜街雨Ω★') expect(ja, c).toContain(c);
    for (const c of '龍م') expect(ja, c).not.toContain(c);
    // The settings screen lists each language in its own language.
    for (const c of '日本語العربية') expect(ja, c).toContain(c);
    const all = collectCharacters(root);
    for (const c of '夜街雨龍مΩ★') expect(all, c).toContain(c);
  });

  it("keeps the digits of a language's numbers", () => {
    const digits = new Intl.NumberFormat('ar').format(1234567890);
    for (const c of digits) expect(collectCharacters(root, ['ar']), c).toContain(c);
  });

  it('knows which languages load a font folder', () => {
    for (const folder of ['ja', 'zh', 'default']) file(`locales/fonts/${folder}/body.woff2`, 'x');
    const of = (...paths: string[]) => fontLanguages(root, paths, 'en');
    expect(of('../locales/fonts/ja/body.woff2')).toEqual(['en', 'ja']);
    expect(of('../locales/fonts/zh/body.woff2')).toEqual(['en', 'zh-TW']);
    expect(of('../locales/fonts/default/body.woff2')).toEqual(['ar', 'en']);
    expect(of('../assets/fonts/body.woff2')).toBeUndefined();
    // Vite emits identical files once, under every name they have.
    expect(of('../locales/fonts/ja/b.woff2', '../locales/fonts/zh/b.woff2')).toEqual([
      'en',
      'ja',
      'zh-TW',
    ]);
    expect(of('../locales/fonts/ja/b.woff2', '../assets/b.woff2')).toBeUndefined();
  });

  it('the Vite plugin subsets each font for its languages', async () => {
    const source = readFileSync(
      join(
        import.meta.dirname,
        '../../../docs/.vitepress/theme/fonts/google-sans-flex-latin-ext.woff2',
      ),
    );
    file('locales/pl.json', { a: 'ąćęłńóśźż' });
    file('locales/fonts/pl/body.woff2', source);
    file('locales/fonts/default/body.woff2', source);
    const asset = (path: string) => ({
      type: 'asset',
      fileName: path.replaceAll('/', '-'),
      originalFileNames: [`../${path}`],
      source: new Uint8Array(source),
    });
    const bundle = {
      pl: asset('locales/fonts/pl/body.woff2'),
      other: asset('locales/fonts/default/body.woff2'),
    };
    const languages: (string[] | undefined)[] = [];
    const generate = fontSubsetting({ root, onReport: (r) => languages.push(r.languages) })
      .generateBundle as unknown as (this: unknown, o: unknown, b: unknown) => Promise<void>;
    await generate.call({ warn: (m: string) => expect.unreachable(m) }, {}, bundle);
    expect(languages).toEqual([
      ['en', 'pl'],
      ['ar', 'en', 'ja', 'zh-TW'],
    ]);
    expect(bundle.other.source.length).toBeLessThan(bundle.pl.source.length);
    expect(bundle.pl.source.length).toBeLessThan(source.length);
  });
});

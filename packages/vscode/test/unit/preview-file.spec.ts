import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { sampleProps, type SampleProp } from '../../src/core/preview-data';
import { addPropsToVariant, mergeProps, previewFileText } from '../../src/preview-file';

const files = (map: Record<string, string>) => ({ read: (path: string) => map[path] });

/** The value of the module a preview file exports, evaluated: what the preview reads. */
function evaluate(text: string): Record<string, unknown> {
  const js = ts.transpileModule(text, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} as Record<string, unknown> };
  new Function('module', 'exports', js)(module, module.exports);
  return module.exports;
}

describe('new preview file', () => {
  it("lists the component's props: required ones with a value, optional ones commented out", () => {
    const text = previewFileText('FramePlayer', [
      { name: 'frames', type: 'array', required: true },
      { name: 'title', type: 'string', required: true },
      { name: 'fps', type: 'number', required: false },
      { name: 'on-click', type: 'function', required: false },
    ]);
    expect(text).toContain('// Props of FramePlayer in the component preview.');
    expect(text).toContain(
      [
        'export default {',
        '    frames: [],',
        "    title: 'title',",
        '    // fps: 1,',
        "    // 'on-click': () => {},",
        "    // $slots: { default: 'Text' },",
        '};',
      ].join('\n'),
    );
  });

  it('still writes a variant for a component without props', () => {
    expect(previewFileText('Logo', [])).toContain(
      "export default {\n    // $slots: { default: 'Text' },\n};",
    );
  });

  it('writes multi-line sample values, commented out line by line when optional', () => {
    const text = previewFileText('Board', [
      { name: 'rows', required: true, value: '[\n  { a: 1 },\n]' },
      { name: 'extra', required: false, value: '{\n  b: 2,\n}' },
    ]);
    expect(text).toContain(
      [
        '    rows: [',
        '      { a: 1 },',
        '    ],',
        '    // extra: {',
        '    //   b: 2,',
        '    // },',
      ].join('\n'),
    );
  });
});

describe('sample props from the prop types', () => {
  const vue = (script: string) =>
    `<script setup lang="ts">\n${script}\n</script>\n<template><div /></template>`;

  it('gives values that fit the names and types', () => {
    const props = sampleProps(
      ts,
      '/game/ui/Scoreboard.vue',
      vue(`
        defineProps<{
          title: string;
          score: number;
          playerName: string;
          description: string;
          color: string;
          visible: boolean;
          isLocked: boolean;
          progress: number;
          mode: 'easy' | 'normal' | 'hard';
          tags: string[];
          onClose: () => void;
          when: Date;
          subtitle?: string;
        }>();`),
      { ...files({}), image: 'assets/hero.png' },
    )!;
    const values = Object.fromEntries(props.map((p) => [p.name, p.value]));
    expect(values).toEqual({
      title: "'Title'",
      score: '1250',
      playerName: "'Alex'",
      description: "'A short line of sample text to see how the component wraps it.'",
      color: "'#ffcc00'",
      visible: 'true',
      isLocked: 'false',
      progress: '0.6',
      mode: "'easy'",
      tags: "['Tag', 'Tag 2', 'Tag 3']",
      onClose: '() => {}',
      when: "new Date('2026-01-15T18:30:00')",
      subtitle: "'Subtitle'",
    });
    expect(props.find((p) => p.name === 'subtitle')?.required).toBe(false);
    expect(props.find((p) => p.name === 'title')?.required).toBe(true);
  });

  it('follows interfaces of the component and of the files it imports', () => {
    const props = sampleProps(
      ts,
      '/game/ui/Results.vue',
      vue(`
        import type { Player } from '../state/players';
        interface Row { player: Player; points: number; rank: number }
        defineProps<{ rows: Row[]; winner: Player }>();`),
      files({
        '/game/state/players.ts': `
          import { Team } from './teams';
          export interface Player { name: string; skin: number; team: Team; avatar?: string }`,
        '/game/state/teams.ts': `export enum Team { Red = 'red', Blue = 'blue' }`,
      }),
    )!;
    const preview = evaluate(previewFileText('Results', props)) as {
      default: {
        rows: {
          player: { name: string; skin: number; team: string };
          points: number;
          rank: number;
        }[];
      };
    };
    expect(preview.default.rows).toEqual([
      { player: { name: 'Alex', skin: 0, team: 'red' }, points: 1250, rank: 1 },
      { player: { name: 'Sam', skin: 1, team: 'blue' }, points: 980, rank: 2 },
      { player: { name: 'Robin', skin: 2, team: 'red' }, points: 640, rank: 3 },
    ]);
    expect(Object.keys(preview.default)).toEqual(['rows', 'winner']);
  });

  it('marks props whose type it cannot build and leaves defaults optional', () => {
    const props = sampleProps(
      ts,
      '/game/scenes/match/ui/MatchHud.vue',
      vue(`
        import type { Match } from '@blacklight/party';
        withDefaults(defineProps<{ match: Match; size?: number; label: string }>(), { label: 'Go' });`),
      files({}),
    )!;
    expect(props).toEqual([
      {
        name: 'match',
        required: true,
        value: '{}',
        note: 'Match: give the fields the component reads',
      },
      { name: 'size', required: false, value: '96' },
      { name: 'label', required: false, value: "'Label'" },
    ]);
  });

  it('reads runtime declarations and type aliases, and ends on self-referencing types', () => {
    const runtime = sampleProps(
      ts,
      '/game/ui/A.vue',
      vue(`defineProps({ count: { type: Number, required: true }, label: String })`),
      files({}),
    );
    expect(runtime).toEqual([
      { name: 'count', required: true, value: '5' },
      { name: 'label', required: false, value: "'Label'" },
    ]);
    const tree = sampleProps(
      ts,
      '/game/ui/Tree.vue',
      vue(`
        type Node = { name: string; children: Node[] };
        type Props = { root: Node; scores: Record<'red' | 'blue', number> };
        defineProps<Props>();`),
      files({}),
    )!;
    const preview = evaluate(previewFileText('Tree', tree)) as {
      default: { root: { name: string; children: unknown[] }; scores: unknown };
    };
    expect(preview.default.root.name).toBe('Alex');
    expect(preview.default.root.children).toHaveLength(3);
    expect(preview.default.scores).toEqual({ red: 1, blue: 2 });
  });

  it('returns nothing for a component without defineProps', () => {
    expect(sampleProps(ts, '/g/ui/X.vue', vue('const a = 1;'), files({}))).toBe(undefined);
    expect(sampleProps(ts, '/g/ui/X.vue', '<template><div /></template>', files({}))).toBe(
      undefined,
    );
  });

  it('completes the samples with the props the running component declares', () => {
    const merged = mergeProps(
      [{ name: 'title', required: false, value: "'Title'" }],
      [
        { name: 'title', type: 'string', required: true },
        { name: 'count', type: 'number', required: true },
      ],
    );
    expect(merged).toEqual([
      { name: 'title', required: true, value: "'Title'" },
      { name: 'count', required: true, value: '1' },
    ]);
  });
});

describe('adding missing props to a variant', () => {
  const props: SampleProp[] = [{ name: 'score', required: true, value: '1250' }];

  it('inserts before the closing brace of the default export, indented like its props', () => {
    const source = "export default {\n  title: 'Pause',\n  // muted: true,\n};\n";
    expect(addPropsToVariant(ts, source, 'default', props)).toBe(
      "export default {\n  title: 'Pause',\n  // muted: true,\n  score: 1250,\n};\n",
    );
  });

  it('adds a comma after a last prop without one, and handles named variants', () => {
    const source =
      "export default { a: 1 };\nexport const paused = {\n    title: 'P'\n} satisfies object;\n";
    expect(addPropsToVariant(ts, source, 'paused', props)).toBe(
      "export default { a: 1 };\nexport const paused = {\n    title: 'P',\n    score: 1250,\n} satisfies object;\n",
    );
  });

  it('breaks a one-line object into lines', () => {
    expect(addPropsToVariant(ts, 'export default { a: 1 };\n', 'default', props)).toBe(
      'export default {\n    a: 1,\n    score: 1250,\n};\n',
    );
  });

  it('refuses a variant that is not an object literal', () => {
    expect(addPropsToVariant(ts, 'export default make();\n', 'default', props)).toBe(undefined);
  });
});

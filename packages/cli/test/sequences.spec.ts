import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { validate, type Schema } from '../src/json-schema';
import { scanAssets } from '../src/project';
import { scanSequences, sequenceIssues, sequences, sequenceTypes } from '../src/sequences';
import schema from '../../core/schema/sequence.schema.json';

const made: string[] = [];
function game(files: Record<string, unknown>): string {
  const root = mkdtempSync(join(tmpdir(), 'bl-seq-'));
  made.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(
      join(root, path),
      typeof content === 'string' ? content : JSON.stringify(content),
    );
  }
  return root;
}
afterAll(() => made.forEach((root) => rmSync(root, { recursive: true, force: true })));

const full = {
  scene: 'harbor',
  duration: 4,
  tracks: [
    {
      type: 'camera',
      after: 'stay',
      properties: { x: [{ at: 0, value: 1, ease: 'linear' }], angle: [{ at: 1, value: 5 }] },
      clips: [
        { at: 0, duration: 1, follow: 'boat', lerp: 1 },
        { at: 1, duration: 1, shake: 5 },
      ],
    },
    {
      type: 'object',
      target: 'hero',
      takeControl: true,
      properties: { 'scale.x': [{ at: 0 }, { at: 1, value: 2, ease: [0.2, 0, 0, 1] }] },
    },
    {
      type: 'light',
      name: 'Lamp',
      target: 'lamp',
      properties: { color: [{ at: 0, value: '#ffaa00' }] },
    },
    { type: 'animation', target: 'hero', clips: [{ at: 0, play: 'walk', speed: 2, then: 'idle' }] },
    { type: 'sound', off: true, clips: [{ at: 0, sound: 'bell', loop: true, bus: 'sfx' }] },
    {
      type: 'music',
      clips: [
        { at: 0, music: 'theme', fade: 1 },
        { at: 2, music: null },
      ],
    },
    { type: 'dialogue', clips: [{ at: 1, duration: 1, text: 'harbor.hello', wait: false }] },
    {
      type: 'fade',
      color: '#000000',
      keys: [
        { at: 0, value: 1 },
        { at: 1, value: 0 },
      ],
    },
    { type: 'marker', markers: [{ at: 1, call: 'openGate', data: { slow: true } }] },
  ],
};

describe('sequences', () => {
  it('has a schema that accepts every track and names what is wrong', () => {
    expect(validate(full, schema as Schema)).toEqual([]);
    const bad = structuredClone(full) as { tracks: Record<string, unknown>[] };
    bad.tracks[7]!.color = 'red';
    bad.tracks[8]!.condition = 'x > 2';
    const said = validate(bad, schema as Schema).map((e) => `${e.path} ${e.message}`);
    expect(said.join('\n')).toContain('tracks.7.color must match');
    expect(said.join('\n')).toContain('tracks.8.condition is not an allowed property');
  });

  it('types names, objects and markers', () => {
    const root = game({
      'package.json': { dependencies: { '@blacklight/sequencer': '1' } },
      'scenes/harbor/intro.sequence.json': full,
      'scenes/cave/intro.sequence.json': {
        tracks: [{ type: 'marker', markers: [{ at: 0, call: 'drip' }] }],
      },
      'sequences/ending.sequence.json': '{ half',
    });
    expect(scanSequences(root)).toEqual([
      'scenes/cave/intro.sequence.json',
      'scenes/harbor/intro.sequence.json',
      'sequences/ending.sequence.json',
    ]);
    expect(scanAssets(root)).toEqual([]);
    const types = sequenceTypes(root);
    expect(types).toContain(
      '"intro": { objects: "boat" | "hero" | "lamp"; markers: "drip" | "openGate" };',
    );
    expect(types).toContain('"scenes/cave/intro": { objects: never; markers: "drip" };');
    expect(types).toContain('"ending": { objects: never; markers: never };');
    expect(sequenceTypes(game({ 'package.json': {} }))).toBe('');
  });

  it('reports scenes and sounds that do not exist', () => {
    const issues = sequenceIssues('scenes/harbor/intro.sequence.json', full, {
      scenes: new Set(['cave']),
      assets: ['assets/sfx/bell.wav'],
    });
    expect(issues.map((i) => i.rule)).toEqual(['sequence-scene', 'missing-asset']);
    expect(issues[1]!.message).toContain('"theme"');
  });

  it('registers the files, with the dialogue box when the game has the UI', async () => {
    const root = game({
      'package.json': { dependencies: { '@blacklight/sequencer': '1', '@blacklight/ui': '1' } },
      'scenes/harbor/intro.sequence.json': full,
    });
    const plugin = sequences({ root, onChange: async () => {} });
    const load = plugin.load as (id: string) => string | undefined;
    expect(load('other')).toBeUndefined();
    const code = load('\0virtual:blacklight/sequences')!;
    expect(code).toContain('"scenes/harbor/intro.sequence.json": s0');
    expect(code).toContain('setupSequencer({ dialogue: sequenceDialogue })');
    expect(code).toContain('import.meta.hot.accept(');
  });
});

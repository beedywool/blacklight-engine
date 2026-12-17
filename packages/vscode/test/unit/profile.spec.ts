// PRO-02, PRO-03: what the profiler panel makes of the frames of a game.
import { describe, expect, it } from 'vitest';
import {
  compareRows,
  graphOf,
  parseRecording,
  recordingText,
  rowsOf,
  totalsOf,
  type ProfileEntry,
  type ProfileFrame,
} from '../../src/core/profile';

const entries: ProfileEntry[] = [
  { id: 0, kind: 'object', name: 'Enemy', scene: 'arena', source: 'objects/enemy/enemy.object.ts' },
  { id: 1, kind: 'engine', name: 'collisions' },
];
const frame = (index: number, enemy: number, collisions = 1): ProfileFrame => ({
  index,
  at: index * 20,
  interval: 20,
  work: enemy + collisions,
  steps: 1,
  objects: 10,
  culled: 0,
  drawCalls: 4,
  times: [
    [0, enemy, 2],
    [1, collisions, 1],
  ],
});
const data = (frames: ProfileFrame[], list = entries) => ({
  session: 's',
  running: false,
  game: 'Test',
  step: 16,
  entries: list,
  frames,
  dropped: 0,
  warnings: [],
});

describe('profiler recordings', () => {
  it('lists what takes time, slowest first, with its average, its worst and its calls', () => {
    expect(rowsOf(entries, [frame(0, 2), frame(1, 6)])).toMatchObject([
      { name: 'Enemy', ms: 4, worst: 6, calls: 2, source: 'objects/enemy/enemy.object.ts' },
      { name: 'collisions', ms: 1, worst: 1, calls: 1 },
    ]);
    expect(rowsOf(entries, [])).toEqual([]);
  });

  it('sums up frames', () => {
    expect(totalsOf([frame(0, 2), frame(1, 20)], 16)).toEqual({
      work: 12,
      p99: 21,
      fps: 50,
      drawCalls: 4,
      objects: 10,
      late: 1,
      frames: 2,
    });
    expect(totalsOf([], 16)).toMatchObject({ work: 0, fps: 0, frames: 0 });
  });

  it('compares by what a line is, not by its id, the largest change first', () => {
    const before = rowsOf(entries, [frame(0, 2)]);
    const other: ProfileEntry[] = [
      { id: 0, kind: 'engine', name: 'collisions' },
      { id: 1, kind: 'object', name: 'Enemy', scene: 'arena' },
      { id: 2, kind: 'effect', name: 'Blur' },
    ];
    const now = rowsOf(other, [
      {
        ...frame(0, 1, 5),
        times: [
          [0, 1, 1],
          [1, 5, 2],
          [2, 0.5, 1],
        ],
      },
    ]);
    expect(compareRows(now, before).map((r) => [r.name, r.before, r.ms])).toEqual([
      ['Enemy', 2, 5],
      ['Blur', 0, 0.5],
      ['collisions', 1, 1],
    ]);
    expect(compareRows([], before)[0]).toMatchObject({ name: 'Enemy', ms: 0, before: 2 });
  });

  it('keeps the peaks of a long recording', () => {
    const frames = Array.from({ length: 5000 }, (_, i) => frame(i, i === 1234 ? 90 : 2));
    const bars = graphOf(frames);
    expect(bars).toHaveLength(600);
    expect(bars).toContainEqual([1234, 91]);
    expect(graphOf(frames.slice(0, 3)).map(([index]) => index)).toEqual([0, 1, 2]);
    expect(graphOf([])).toEqual([]);
  });

  it('reads what it wrote, and refuses the rest', () => {
    const text = recordingText(data([frame(0, 1.23456)]), new Date(0));
    const read = parseRecording(text);
    expect(read.date).toBe('1970-01-01T00:00:00.000Z');
    expect(read.frames[0]!.times[0]).toEqual([0, 1.235, 2]);
    for (const bad of [
      'x',
      'null',
      '{}',
      JSON.stringify({ ...read, version: 2 }),
      JSON.stringify({ ...read, frames: [{ index: 0 }] }),
      JSON.stringify({ ...read, entries: [{ id: 0, kind: 'other', name: 'x' }] }),
    ])
      expect(() => parseRecording(bad)).toThrow();
  });
});

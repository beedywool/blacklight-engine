// The edits of the sequence editor, on files alone.
import { describe, expect, it } from 'vitest';
import {
  addItem,
  addTrack,
  clock,
  copyItems,
  edges,
  itemsOf,
  moveItems,
  moveTrack,
  newItem,
  newTrack,
  pasteItems,
  printSequence,
  readSequence,
  removeItems,
  removeProperty,
  rulerStep,
  setKey,
  snapTimes,
  TRACK_TYPES,
  trimItems,
  updateItems,
  updateTrack,
  type ItemRef,
  type SequenceFile,
} from '../../src/core/sequence';
import { sequenceFile } from '../../src/core/templates';

const file: SequenceFile = {
  tracks: [
    {
      type: 'object',
      target: 'Hero',
      properties: {
        x: [
          { at: 0, value: 0 },
          { at: 1, value: 10 },
          { at: 2, value: 20 },
        ],
      },
    },
    { type: 'dialogue', clips: [{ at: 1, duration: 2, text: 'Hi' }] },
    { type: 'music', clips: [{ at: 0, music: 'theme' }] },
  ],
};
const x = (index: number): ItemRef => ({ track: 0, lane: 'key:x', index });
const line: ItemRef = { track: 1, lane: 'clips', index: 0 };
const times = (f: SequenceFile, ref: ItemRef = x(0)) =>
  itemsOf(f.tracks[ref.track], ref.lane).map((i) => i.at);

describe('edits of a sequence', () => {
  it('reads and prints files, and says what is wrong with one', () => {
    expect(readSequence('  ')).toEqual({ tracks: [] });
    expect(readSequence(printSequence(file))).toEqual(file);
    expect(readSequence(sequenceFile(2)).tracks).toHaveLength(1);
    expect(() => readSequence('{')).toThrow(/not valid JSON/);
  });

  it('moves items together, keeps them sorted and never before 0', () => {
    const past = moveItems(file, [x(0)], 1.5);
    expect(times(past.file)).toEqual([1, 1.5, 2]);
    expect(past.selection).toEqual([x(1)]);
    expect(times(moveItems(file, [x(1), x(2), line], -5).file)).toEqual([0, 1]);
    // The key that was moved replaces the one it lands on.
    const onto = moveItems(file, [x(0)], 1);
    expect(itemsOf(onto.file.tracks[0], 'key:x')).toEqual([
      { at: 1, value: 0 },
      { at: 2, value: 20 },
    ]);
  });

  it('trims clips from both edges', () => {
    const clip = (by: number, edge: 'start' | 'end') =>
      itemsOf(trimItems(file, [line], edge, by).file.tracks[1], 'clips')[0];
    expect(clip(0.5, 'start')).toMatchObject({ at: 1.5, duration: 1.5 });
    expect(clip(-9, 'start')).toMatchObject({ at: 0, duration: 3 });
    expect(clip(9, 'start')).toMatchObject({ at: 2.95, duration: 0.05 });
    expect(clip(-9, 'end')).toMatchObject({ at: 1, duration: 0.05 });
    // A key has no length.
    expect(trimItems(file, [x(1)], 'end', 1).file).toEqual(file);
  });

  it('adds, changes and removes', () => {
    expect(newItem(file, 0, 'key:x', 1.5)).toEqual({ at: 1.5, value: 15 });
    expect(newItem(file, 1, 'clips', 4)).toEqual({ at: 4, duration: 2, text: 'Hi' });
    const added = addItem(file, 0, 'key:x', { at: 0.5, value: 3 });
    expect(added.selection).toEqual([x(1)]);
    expect(setKey(file, 0, 'x', 1, 99).file.tracks[0]).toMatchObject({
      properties: { x: [{}, { at: 1, value: 99 }, {}] },
    });
    expect(setKey(file, 0, 'y', 1, 5).file.tracks[0]).toMatchObject({
      properties: { y: [{ at: 1, value: 5 }] },
    });
    expect(updateItems(file, [x(0)], { value: undefined }).file.tracks[0]).toMatchObject({
      properties: { x: [{ at: 0 }, {}, {}] },
    });
    expect(times(removeItems(file, [x(0), x(2)]).file)).toEqual([1]);
    expect(removeProperty(file, 0, 'x').tracks[0]).toMatchObject({ properties: {} });
    expect(moveTrack(file, 0, 2).tracks.map((t) => t.type)).toEqual([
      'dialogue',
      'music',
      'object',
    ]);
    expect(updateTrack(updateTrack(file, 2, { off: true }), 2, { off: undefined })).toEqual(file);
  });

  it('gives every type of track something to drag, in a file that reads back', () => {
    for (const type of TRACK_TYPES) {
      const { file: next, selection } = addTrack(file, newTrack(type, { at: 1 }));
      expect(selection, type).toHaveLength(1);
      expect(readSequence(printSequence(next)), type).toEqual(next);
    }
  });

  it('pastes at the playhead: on the track at hand, else where it came from', () => {
    const copied = copyItems(file, [x(1), x(2), line]);
    const back = pasteItems(file, copied, 5);
    expect(times(back.file)).toEqual([0, 1, 2, 5, 6]);
    expect(times(back.file, line)).toEqual([1, 5]);
    expect(back.selection).toHaveLength(3);
    const two = addTrack(file, { type: 'object', target: 'Coin', properties: {} }).file;
    const onto = pasteItems(two, copyItems(two, [x(0)]), 3, 3);
    expect(onto.file.tracks[3]).toMatchObject({ properties: { x: [{ at: 3, value: 0 }] } });
    expect(pasteItems({ tracks: [] }, copied, 0).selection).toEqual([]);
  });

  it('snaps to what is near, people’s items before the ruler', () => {
    expect(edges(file, [line])).toEqual([0, 1, 2]);
    expect(snapTimes([1.96], [2.01], 0.5, 0.1)).toMatchObject({ line: 2 });
    expect(snapTimes([1.98], [1.96], 2, 0.1)).toMatchObject({ line: 1.96 });
    expect(snapTimes([0.3], [1], 0.5, 0.05)).toEqual({ by: 0 });
    // Either edge of a clip may catch.
    expect(snapTimes([1.2, 2.96], [3], 10, 0.1).by).toBeCloseTo(0.04);
    expect(rulerStep(100)).toBe(1);
    expect([clock(62.5), clock(59.999), clock(60, 0)]).toEqual(['1:02.50', '1:00.00', '1:00']);
  });
});

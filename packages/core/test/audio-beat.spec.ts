import { describe, expect, it } from 'vitest';
import { filePosition, untilCue, type TrackTiming } from '../src/audio-beat';
import { layerLevel } from '../src/audio-music';

// 120 bpm: a beat every 0.5 s, a bar every 2 s.
const track = (more: Partial<TrackTiming> = {}): TrackTiming => ({
  bpm: 120,
  beatsPerBar: 4,
  firstBeat: 0,
  loopStart: 0,
  loopEnd: 8,
  duration: 8,
  ...more,
});

describe('filePosition', () => {
  it('counts the loops, with an intro played once', () => {
    expect(filePosition(3, track())).toBe(3);
    expect(filePosition(17, track())).toBeCloseTo(1);
    const intro = track({ loopStart: 2 });
    expect(filePosition(8, intro)).toBeCloseTo(2);
    expect(filePosition(15, intro)).toBeCloseTo(3);
    expect(filePosition(1, track(), 3)).toBe(4);
  });

  it('stays at the end of a track that plays once', () => {
    expect(filePosition(20, track({ loopEnd: undefined }))).toBe(8);
  });
});

describe('untilCue', () => {
  it('waits for the next beat, bar or end', () => {
    expect(untilCue(0.6, 'now', track())).toBe(0);
    expect(untilCue(0.6, 'beat', track())).toBeCloseTo(0.4);
    expect(untilCue(0.6, 'bar', track())).toBeCloseTo(1.4);
    expect(untilCue(0.6, 'end', track())).toBeCloseTo(7.4);
    expect(untilCue(0.6, 'bar', track({ beatsPerBar: 3 }))).toBeCloseTo(0.9);
  });

  it('is on the beat already, whatever the rounding', () => {
    expect(untilCue(2, 'bar', track())).toBeCloseTo(0);
    expect(untilCue(2.0000001, 'bar', track())).toBeCloseTo(0);
    expect(untilCue(1.9999999, 'bar', track())).toBeCloseTo(0);
  });

  it('starts counting at the first beat', () => {
    expect(untilCue(0, 'bar', track({ firstBeat: 0.3 }))).toBeCloseTo(0.3);
    expect(untilCue(0.4, 'bar', track({ firstBeat: 0.3 }))).toBeCloseTo(1.9);
  });

  it('goes through the loop when no cue is left before it', () => {
    // Ends in the middle of a bar: the loop starts a new one.
    expect(untilCue(6.5, 'bar', track({ loopEnd: 7, duration: 7 }))).toBeCloseTo(0.5);
    // The loop starts half a beat after one: the next beat of the file is the cue.
    expect(untilCue(6.9, 'beat', track({ loopStart: 0.25, loopEnd: 7 }))).toBeCloseTo(0.35);
  });

  it('does not wait for beats without a tempo', () => {
    expect(untilCue(3, 'bar', track({ bpm: undefined }))).toBe(0);
    expect(untilCue(3, 'end', track({ bpm: undefined }))).toBe(5);
  });
});

describe('layerLevel', () => {
  it('shares the intensity between layers that say nothing', () => {
    const [first, second] = [0, 1].map((i) => layerLevel({ key: 'x' as never }, i, 2));
    expect([0, 0.25, 0.5, 1].map(first!)).toEqual([0, 0.5, 1, 1]);
    expect([0, 0.5, 0.75, 1].map(second!)).toEqual([0, 0, 0.5, 1]);
  });

  it('follows from, to and volume, or a function', () => {
    const level = layerLevel({ key: 'x' as never, from: 0.2, to: 0.6, volume: 0.5 }, 0, 1);
    expect(level(0.1)).toBe(0);
    expect(level(0.4)).toBeCloseTo(0.25);
    expect(level(1)).toBe(0.5);
    const step = layerLevel({ key: 'x' as never, from: 0.5, to: 0.5 }, 0, 1);
    expect([0.49, 0.5].map(step)).toEqual([0, 1]);
    const leaves = layerLevel({ key: 'x' as never, volume: (i) => 1 - 2 * i }, 0, 1);
    expect([0, 0.25, 1].map(leaves)).toEqual([1, 0.5, 0]);
  });
});

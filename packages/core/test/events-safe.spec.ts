// A frame listener that throws does not stop the others (a frozen picture on the console, 2026-12-21).
import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/events';

describe('EventBus.emitSafely', () => {
  it('runs every listener, giving the errors to onError', () => {
    const bus = new EventBus<{ frame: { deltaMS: number } }>();
    const seen: number[] = [];
    const errors: unknown[] = [];
    bus.on('frame', () => seen.push(1));
    bus.on('frame', () => {
      throw new Error('broken listener');
    });
    bus.on('frame', ({ deltaMS }) => seen.push(deltaMS));
    bus.emitSafely('frame', { deltaMS: 16 }, (error) => errors.push(error));
    bus.emitSafely('frame', { deltaMS: 17 }, (error) => errors.push(error));
    expect(seen).toEqual([1, 16, 1, 17]);
    expect(errors.map((e) => (e as Error).message)).toEqual(['broken listener', 'broken listener']);
  });
});

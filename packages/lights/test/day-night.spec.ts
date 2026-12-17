import { describe, expect, it } from 'vitest';
import { DayNight, type MomentEvent } from '../src/day-night';
import { testScene } from './helpers';

function clock(props: Partial<DayNight> = {}) {
  const scene = testScene();
  const object = scene.spawn(DayNight, props as never) as DayNight;
  const events: MomentEvent[] = [];
  object.onMoment((event) => events.push(event));
  return { scene, clock: object, events };
}

describe('DayNight', () => {
  it('runs on game time', () => {
    const { scene, clock: c } = clock({ hour: 12, dayLength: 24 }); // one hour per second
    scene.tick(60);
    expect(c.hour).toBeCloseTo(13, 6);
    c.running = false;
    scene.tick(60);
    expect(c.hour).toBeCloseTo(13, 6);
  });

  it('starts each moment once, on the step that reaches it, and counts days', () => {
    const { scene, clock: c, events } = clock({ hour: 12, dayLength: 24 });
    scene.tick(6 * 60);
    expect(events).toEqual([{ name: 'dusk', day: 0 }]);
    expect(c.moment).toBe('dusk');
    scene.tick(24 * 60);
    expect(events.slice(1)).toEqual([
      { name: 'night', day: 0 },
      { name: 'dawn', day: 1 },
      { name: 'day', day: 1 },
      { name: 'dusk', day: 1 },
    ]);
    expect(c.day).toBe(1);
  });

  it('starts every moment a long step passes, and none when the hour is set', () => {
    const { clock: c, events } = clock({ hour: 5 });
    c.advance(48);
    expect(events.map((e) => e.name)).toEqual([
      'dawn',
      'day',
      'dusk',
      'night',
      'dawn',
      'day',
      'dusk',
      'night',
    ]);
    expect(c.hour).toBeCloseTo(5, 9);
    expect(c.day).toBe(2);
    events.length = 0;
    c.hour = 20;
    expect(events).toEqual([]);
    expect(c.moment).toBe('dusk');
  });

  it('moves from one color to the next, across midnight too', () => {
    const { clock: c } = clock();
    c.moments = [
      { name: 'day', at: 6, color: 0xffffff },
      { name: 'night', at: 18, color: 0x000000 },
    ];
    const at = (hour: number) => {
      c.hour = hour;
      return c.color;
    };
    expect(at(6)).toBe(0xffffff);
    expect(at(12)).toBe(0x808080);
    expect(at(18)).toBe(0x000000);
    expect(at(0)).toBe(0x808080);
    expect(at(3)).toBe(0xbfbfbf);
    c.moments = [];
    expect(c.color).toBe(0xffffff);
    expect(c.moment).toBeUndefined();
  });

  it('comes back with a snapshot, through JSON, and starts the same moments again', () => {
    const { scene, clock: c, events } = clock({ hour: 17.5, dayLength: 48 });
    const saved = JSON.parse(JSON.stringify({ ...scene.snapshot(), memory: undefined }));
    scene.tick(120);
    const { hour } = c;
    expect(events).toHaveLength(1);
    c.destroy();
    scene.restore(saved);
    const again = scene.find(DayNight)!;
    expect(again.hour).toBe(17.5);
    expect(again.dayLength).toBe(48);
    const replay: MomentEvent[] = [];
    again.onMoment((event) => replay.push(event));
    scene.tick(120);
    expect(again.hour).toBe(hour);
    expect(replay).toEqual(events);
  });
});

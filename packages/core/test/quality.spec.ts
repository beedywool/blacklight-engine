// OPT-10: the level follows the frame rate, and nothing of the simulation follows the level.
import { describe, expect, it } from 'vitest';
import { resolveConfig } from '../src/config';
import { Particles } from '../src/objects/particles';
import { Quality, QUALITY_LEVELS } from '../src/quality';
import { testScene } from './helpers';

/** Shows frames for `seconds`; `ms` gives the length of a frame, by level. */
function play(quality: Quality, seconds: number, ms: (level: number) => number): number[] {
  const levels = [quality.level];
  for (let t = 0; t < seconds * 1000;) {
    const frame = ms(quality.level);
    quality.frame(frame);
    t += frame;
    if (quality.level !== levels.at(-1)) levels.push(quality.level);
  }
  return levels;
}
const auto = () => Object.assign(new Quality(), { auto: true });

describe('automatic quality', () => {
  it('does nothing unless asked', () => {
    const quality = new Quality();
    expect(play(quality, 30, () => 40)).toEqual([0]);
    expect(quality.drawn).toEqual({ resolution: 1, lights: 0, particles: 1 });
  });

  it('goes down one level per second until frames are short enough, and stays', () => {
    const quality = auto();
    expect(play(quality, 8, (level) => (level < 2 ? 25 : 16.7))).toEqual([0, 1, 2]);
  });

  it('goes up again after ten good seconds, one level at a time', () => {
    const quality = auto();
    play(quality, 8, () => 25);
    quality.level = 3;
    quality.auto = true;
    expect(play(quality, 9, () => 16.7)).toEqual([3]);
    expect(play(quality, 5, () => 16.7)).toEqual([3, 2]);
    expect(play(quality, 25, () => 16.7)).toEqual([2, 1, 0]);
  });

  it('waits longer each time going up was too much', () => {
    const quality = auto();
    const levels = play(quality, 120, (level) => (level === 0 ? 25 : 16.7));
    // Without the longer waits it would change about 20 times.
    expect(levels.length).toBeGreaterThan(3);
    expect(levels.length).toBeLessThan(10);
  });

  it('draws everything again when drawing less does not help', () => {
    const quality = auto();
    expect(play(quality, 10, () => 30)).toEqual([0, 1, 2, 3, 0]);
    expect(play(quality, 40, () => 30)).toEqual([0]);
  });

  it('ignores stalls and one slow frame', () => {
    const quality = auto();
    expect(play(quality, 60, () => 900)).toEqual([0]);
    let frame = 0;
    expect(play(quality, 10, () => (frame++ % 60 === 0 ? 60 : 16.7))).toEqual([0]);
  });

  it('keeps a level set by hand, and goes back to 0 when auto is turned off', () => {
    const changes: number[] = [];
    const quality: Quality = new Quality(() => changes.push(quality.level));
    quality.auto = true;
    quality.level = 9;
    expect([quality.level, quality.auto]).toEqual([3, false]);
    expect(play(quality, 30, () => 16.7)).toEqual([3]);
    quality.auto = true;
    quality.auto = false;
    expect(changes).toEqual([3, 0]);
  });

  it('checks the config', () => {
    const config = { name: 'a', entry: 'main', resolution: { width: 1, height: 1 } };
    expect(() => resolveConfig({ ...config, quality: 'low' } as never)).toThrow('`quality`');
  });

  it('leaves the simulation alone: same snapshot, random numbers and particle count', () => {
    const run = (level: number) => {
      const scene = testScene();
      const quality = new Quality();
      quality.level = level;
      Object.assign(scene.game, { quality });
      const smoke = scene.spawn(Particles, { options: { texture: 'x', rate: 60, speed: 50 } });
      Object.assign(smoke, { texture: () => undefined });
      scene.tick(40);
      const drawn = (smoke as unknown as { container: { particleChildren: unknown[] } }).container
        .particleChildren.length;
      return { state: JSON.stringify(scene.snapshot()), count: smoke.count, drawn };
    };
    const full = run(0);
    const low = run(3);
    expect(full.drawn).toBe(full.count);
    expect(low.drawn).toBe(Math.floor(low.count * QUALITY_LEVELS[3].particles + 1e-6));
    expect(low.count).toBe(full.count);
    expect(low.state).toBe(full.state);
  });
});

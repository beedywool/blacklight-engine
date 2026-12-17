// ACT-04: waves and spawners as data.
import { GameObject, Scene } from '@blacklight/core';
import { describe, expect, it } from 'vitest';
import { WaveSpawner, defineWaves, fighter, type WaveInfo } from '../src/index';
import { testScene } from './helpers';

class Imp extends GameObject {
  level = 1;
}
const brute = fighter({ health: 5, onDefeat: () => {} });
class Brute extends GameObject {
  static override behaviors = [brute];
}

const waves = defineWaves({
  places: {
    gate: { x: 10, y: 20 },
    doors: [
      { x: 1, y: 0 },
      { x: 2, y: 0 },
    ],
    field: { x: 100, y: 100, width: 50, height: 20 },
  },
  waves: [
    { groups: [{ spawn: Imp, count: 3, at: 'doors', every: 100, props: { level: 4 } }], rest: 500 },
    {
      name: 'mixed',
      max: 2,
      groups: [
        { spawn: Imp, count: 3, at: ['gate', 'field'] },
        { spawn: Brute, at: 'gate', delay: 200 },
      ],
    },
  ],
});

const log: string[] = [];
class Waves extends WaveSpawner {
  static override waves = waves;
  override onWaveStart(info: WaveInfo) {
    log.push(`start ${info.number} ${info.name ?? ''}`);
  }
  override onWaveEnd(info: WaveInfo) {
    log.push(`end ${info.number}`);
  }
  override onDone() {
    log.push('done');
  }
}
class Level extends Scene {
  waves!: Waves;
  override create() {
    log.length = 0;
    this.waves = this.spawn(Waves);
  }
}

describe('waves', () => {
  it('spawns on time and place, waits for the end, rests', async () => {
    const scene = await testScene(Level);
    const imps = () => scene.findAll(Imp);
    scene.tick(1);
    expect(log).toEqual(['start 1 ']);
    expect(imps().map((i) => [i.x, i.level])).toEqual([[1, 4]]);
    expect(scene.waves.remaining).toBe(3);
    scene.tick(12);
    expect(imps().map((i) => i.x)).toEqual([1, 2, 1]);
    for (const imp of imps()) imp.destroy();
    scene.tick(1);
    expect(log.at(-1)).toBe('end 1');
    expect(scene.waves.phase).toBe('rest');
    scene.tick(29);
    expect(log.at(-1)).toBe('end 1');
    scene.tick(1);
    expect(log.at(-1)).toBe('start 2 mixed');

    // Two at once, at the gate and somewhere in the field.
    expect(imps()).toHaveLength(2);
    expect([imps()[0]!.x, imps()[0]!.y]).toEqual([10, 20]);
    expect(imps()[1]!.x).toBeGreaterThanOrEqual(100);
    expect(imps()[1]!.x).toBeLessThan(150);
    scene.tick(20);
    expect(scene.waves.remaining).toBe(4);
    for (const imp of imps()) imp.destroy();
    scene.tick(1);
    const [boss] = scene.findAll(Brute);
    expect(boss).toBeDefined();
    for (const imp of imps()) imp.destroy();
    // Beaten but still there, as a body: it counts as gone.
    brute.of(boss!).hurt({ damage: 5 });
    const done: string[] = [];
    scene.events.on('waves-done', () => done.push('done'));
    scene.tick(1);
    expect(log.slice(-2)).toEqual(['end 2', 'done']);
    expect([done.length, scene.waves.phase]).toEqual([1, 'done']);
  });

  it('can start later, skip a rest, follow a clock and never end', async () => {
    class Endless extends WaveSpawner {
      static override waves = defineWaves({
        places: { gate: { x: 0, y: 0 } },
        waves: [{ groups: [{ spawn: Imp, count: 2, at: 'gate' }], until: 100, rest: 5000 }],
        endless: { growth: 1.5 },
      });
    }
    const scene = await testScene(class extends Scene {});
    const one = scene.spawn(Endless, { autoStart: false });
    scene.tick(10);
    expect(one.phase).toBe('idle');
    one.start(100);
    scene.tick(6);
    expect(one.living).toHaveLength(2);
    scene.tick(6);
    expect(one.phase).toBe('rest');
    one.skipRest();
    scene.tick(1);
    expect([one.round, one.number, one.living.length]).toEqual([1, 2, 5]);
  });

  it('names a place that does not exist', () => {
    expect(() =>
      defineWaves({
        places: { gate: { x: 0, y: 0 } },
        waves: [{ groups: [{ spawn: 'Imp', at: 'gat' as never }] }],
      }),
    ).toThrow(/Wave 1 spawns at "gat".*"gate"/);
  });
});

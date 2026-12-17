// AudioZone asks for an effect while the camera or an object is inside, and gives it back.
import { describe, expect, it } from 'vitest';
import { AudioZone } from '../src/objects/audio-zone';
import { GameObject } from '../src/objects/game-object';
import type { AudioEffect } from '../src/audio-effects';
import { mapScene } from './map-helpers';

class Hero extends GameObject {
  static override hitbox = { type: 'circle' as const, radius: 5 };
}
const box = (width: number, height: number) =>
  ({ type: 'box', x: 0, y: 0, width, height }) as const;

function setup() {
  const scene = mapScene();
  const log: string[] = [];
  Object.assign(scene.game.audio, {
    enter: (effect: AudioEffect, fade: number, priority: number) => {
      log.push(`in ${effect.reverb} ${fade} ${priority}`);
      return () => log.push(`out ${effect.reverb}`);
    },
  });
  return { scene, log };
}

describe('AudioZone', () => {
  it('follows the object it detects', () => {
    const { scene, log } = setup();
    const zone = scene.spawn(AudioZone, {
      x: 100,
      hitbox: box(100, 100),
      detects: 'Hero',
      effect: { reverb: 0.6 },
      fade: 200,
      priority: 2,
    });
    const hero = scene.spawn(Hero, { x: 20, y: 50 });
    scene.tick();
    expect(zone.active).toBe(false);
    hero.x = 150;
    scene.tick(3);
    expect(zone.active).toBe(true);
    hero.x = 20;
    scene.tick();
    expect(log).toEqual(['in 0.6 200 2', 'out 0.6']);
  });

  it('follows the camera without `detects`', () => {
    const { scene, log } = setup();
    scene.spawn(AudioZone, { x: 5000, hitbox: box(400, 400), effect: { reverb: 0.1 } });
    scene.tick();
    expect(log).toEqual([]);
    scene.camera.centerOn(5200, 200);
    scene.tick(2);
    expect(log).toEqual(['in 0.1 400 0']);
  });

  it('gives the sound back when destroyed, and changes it without a gap', () => {
    const { scene, log } = setup();
    scene.camera.centerOn(0, 0);
    const zone = scene.spawn(AudioZone, { x: -50, y: -50, hitbox: box(100, 100) });
    zone.effect = { reverb: 1 };
    scene.tick();
    zone.effect = { reverb: 2 };
    scene.tick();
    zone.destroy();
    expect(log).toEqual(['in 1 400 0', 'in 2 400 0', 'out 1', 'out 2']);
  });

  it('keeps playing through a restore', () => {
    const { scene, log } = setup();
    scene.camera.centerOn(0, 0);
    scene.spawn(AudioZone, { x: -50, y: -50, hitbox: box(100, 100), effect: { reverb: 1 } });
    scene.tick();
    const snapshot = scene.snapshot();
    scene.tick(3);
    scene.restore(snapshot);
    scene.tick(3);
    expect(log).toEqual(['in 1 400 0']);
  });
});

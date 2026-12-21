// Scenes where nothing reacts to contacts skip collision detection; asking for contacts still works.
import { describe, expect, it, vi } from 'vitest';
import { GameObject } from '../src/objects/game-object';
import { Random } from '../src/random';
import { Sprite } from '../src/objects/sprite';
import { Texture, TextureSource } from 'pixi.js';
import { testScene } from './helpers';

const box = { hitbox: { type: 'box', width: 10, height: 10 } } as const;

function spied() {
  const scene = testScene();
  const detect = vi.spyOn(scene.collisions as unknown as { detect(): unknown }, 'detect');
  return { scene, detect };
}

describe('collision detection skipped when unused', () => {
  it('skips steps while no object reacts, and reports contacts asked for', () => {
    const { scene, detect } = spied();
    const [a, b] = [scene.spawn(GameObject, box), scene.spawn(GameObject, box)];
    scene.tick();
    scene.tick();
    expect(detect).not.toHaveBeenCalled();
    expect(a.contacts).toEqual([b]);
    expect(detect).toHaveBeenCalledTimes(1);
    // The game reads contacts: every step detects from now on.
    scene.tick();
    expect(detect).toHaveBeenCalledTimes(2);
  });

  it('detects while an object has a contact callback, and reports what began during the gap', () => {
    const { scene, detect } = spied();
    const [a, b] = [scene.spawn(GameObject, box), scene.spawn(GameObject, box)];
    scene.tick();
    expect(detect).not.toHaveBeenCalled();
    const seen: number[] = [];
    class Listener extends GameObject {
      override onCollide(other: GameObject) {
        seen.push(other.id);
      }
    }
    const l = scene.spawn(Listener, box);
    scene.tick();
    expect(detect).toHaveBeenCalledTimes(1);
    expect(seen.sort()).toEqual([a.id, b.id].sort());
    l.destroy();
    scene.tick();
    expect(detect).toHaveBeenCalledTimes(1);
  });

  it('detects for objects overriding afterContacts or onLeave', () => {
    class After extends GameObject {
      override afterContacts() {}
    }
    class Leaver extends GameObject {
      override onLeave() {}
    }
    expect(testScene().spawn(GameObject, box).usesContacts).toBe(false);
    for (const Type of [After, Leaver]) {
      const { scene, detect } = spied();
      scene.spawn(Type, box);
      scene.tick();
      expect(detect).toHaveBeenCalledTimes(1);
    }
  });

  it('always detects in synced scenes (rollback saves contacts) and when turned off', () => {
    const synced = spied();
    synced.scene.synced = true;
    synced.scene.spawn(GameObject, box);
    synced.scene.tick();
    expect(synced.detect).toHaveBeenCalledTimes(1);

    const off = spied();
    off.scene.collisions.skipUnused = false;
    off.scene.spawn(GameObject, box);
    off.scene.tick();
    expect(off.detect).toHaveBeenCalledTimes(1);
  });

  it('captures no contacts after skipped steps, without detecting nor stopping the skipping', () => {
    const { scene, detect } = spied();
    scene.spawn(GameObject, box);
    scene.spawn(GameObject, box);
    scene.tick();
    expect(scene.collisions.capture().contacts).toEqual([]);
    scene.tick();
    expect(detect).not.toHaveBeenCalled();
  });

  it('gives no hitbox to a sprite whose picture was freed, even when contacts are read then', () => {
    const scene = testScene();
    const sprite = scene.spawn(Sprite, { hitbox: 'auto' } as never);
    // Its own picture, 16 × 16, freed below (as a scene's assets are when it ends).
    sprite.view.texture = new Texture({ source: new TextureSource({ width: 16, height: 16 }) });
    scene.spawn(GameObject, box);
    scene.tick();
    expect(sprite.contacts.length).toBe(1);
    sprite.view.texture.destroy(true);
    expect(() => sprite.contacts).not.toThrow();
    sprite.view.destroy();
    expect(() => scene.tick()).not.toThrow();
    expect(sprite.worldShape()).toBeUndefined();
  });

  it('never throws and reports the same contacts as always detecting, whatever the order of skips', () => {
    class Listener extends GameObject {
      override onCollide() {}
    }
    const play = (skip: boolean) => {
      const random = new Random(7);
      const scene = testScene();
      scene.collisions.skipUnused = skip;
      const seen: string[] = [];
      for (let step = 0; step < 300; step++) {
        const what = random.next();
        const live = scene.objects;
        if (what < 0.2) scene.spawn(GameObject, { ...box, x: random.float(0, 60), y: 0 });
        else if (what < 0.25) scene.spawn(Listener, { ...box, x: random.float(0, 60), y: 0 });
        else if (what < 0.35 && live.length > 0) live[random.int(0, live.length - 1)]!.destroy();
        else if (what < 0.4) scene.synced = !scene.synced;
        else if (what < 0.45) {
          const state = scene.collisions.capture();
          scene.collisions.restore(state, (id) => scene.objects.find((o) => o.id === id));
        }
        scene.tick();
      }
      for (const o of scene.objects) seen.push(`${o.id}:${o.contacts.map((c) => c.id).sort()}`);
      return seen;
    };
    expect(play(true)).toEqual(play(false));
  });
});

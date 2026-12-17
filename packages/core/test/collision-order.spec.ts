// OPT-06: the same objects, moved the same way, give the same contacts, callbacks and positions, in
// the same order, as the collision code before it made less garbage.
import { describe, expect, it } from 'vitest';
import type { CollisionWorld } from '../src/collision/world';
import { GameObject } from '../src/objects/game-object';
import { Random } from '../src/random';
import type { Scene } from '../src/scene';
import { CollisionWorld as OldWorld } from './old/world';
import { testScene } from './helpers';

/** Plays a random crowd and writes down everything the collision code says. */
function play(seed: number, old: boolean): string[] {
  const log: string[] = [];
  const random = new Random(seed);
  const scene = testScene();
  if (old)
    (scene as { collisions: CollisionWorld }).collisions = new OldWorld(
      () => scene.objects,
    ) as unknown as CollisionWorld;

  class Body extends GameObject {
    override onCollide(other: GameObject, contact: { penetration: object }) {
      log.push(`${scene.steps} ${this.id}+${other.id} ${JSON.stringify(contact.penetration)}`);
      // Game code moves, destroys and spawns in the middle of the callbacks.
      const what = random.next();
      if (what < 0.05) other.destroy();
      else if (what < 0.1) this.destroy();
      else if (what < 0.2) this.teleport(this.x + 40, this.y - 10);
      else if (what < 0.25) spawn();
    }
    override onCollideEnd(other: GameObject) {
      log.push(`${scene.steps} ${this.id}-${other.id}`);
    }
    override onLeave(side: string) {
      log.push(`${scene.steps} ${this.id} leaves ${side}`);
      if (random.chance(0.5)) this.velocity.scale(-1);
      else scene.objects[0]?.teleport(-500, 0);
    }
    override afterContacts() {
      log.push(`${this.id}:${this.contacts.map((c) => c.id).join()}`);
    }
  }

  const layers = ['a', 'b', 'c'];
  const spawn = () => {
    const size = random.float(5, random.chance(0.15) ? 300 : 40);
    const shape = random.int(0, 3);
    const body = scene.spawn(Body, {
      x: random.float(0, 640),
      y: random.float(0, 360),
      rotation: random.chance(0.3) ? random.float(0, 6) : 0,
      hitbox:
        shape === 0
          ? { type: 'circle', radius: size / 2 }
          : shape === 1
            ? {
                type: 'polygon',
                points: [
                  [0, 0],
                  [size, size / 2],
                  [0, size],
                ],
              }
            : shape === 2 && random.chance(0.2)
              ? 'none'
              : { type: 'box', width: size, height: size / 2 },
      collision: {
        layer: random.pick(layers),
        ...(random.chance(0.6) && { mask: [random.pick(layers), random.pick(layers)] }),
        solid: random.chance(0.25),
        jumpThru: random.chance(0.15),
      },
    });
    body.velocity.set(random.float(-300, 300), random.float(-300, 300));
    if (random.chance(0.1)) {
      const child = new Body();
      child.hitbox = { type: 'box', width: 30, height: 30 };
      scene.add(child, { parent: body });
    }
  };
  for (let i = 0; i < 50; i++) spawn();

  let saved: ReturnType<Scene['snapshot']> | undefined;
  for (let i = 0; i < 50; i++) {
    for (const object of [...scene.objects]) {
      if (!random.chance(0.1)) continue;
      const moved = object.move(
        random.float(-60, 60),
        random.float(-60, 60),
        random.int(0, 2),
        random.int(0, 2),
      );
      log.push(
        `${object.id} at ${object.x} ${object.y} ${moved.blockedX} ${moved.blockedY} ${moved.touched.map((o) => o.id).join()}`,
      );
    }
    scene.tick();
    log.push(JSON.stringify(scene.collisions.capture()));
    const area = { kind: 'circle', x: 300, y: 200, radius: 90 } as const;
    log.push(`query ${scene.query(area).map((o) => o.id)}`);
    if (i === 20) saved = scene.snapshot();
    if (i === 30) scene.restore(saved!);
  }
  return log;
}

describe('collisions against the previous implementation', () => {
  it('reports the same contacts and moves in the same order in 8 random crowds', () => {
    let collides = 0;
    for (let seed = 0; seed < 8; seed++) {
      const now = play(seed, false);
      expect(now, `seed ${seed}`).toEqual(play(seed, true));
      collides += now.filter((line) => line.includes('+')).length;
    }
    expect(collides).toBeGreaterThan(500);
  }, 30_000);

  it('forgets a destroyed object on both sides, and keeps no object from the last step', () => {
    const scene = testScene();
    const spec = { hitbox: { type: 'box', width: 10, height: 10 } } as const;
    const [a, b] = [scene.spawn(GameObject, spec), scene.spawn(GameObject, spec)];
    scene.tick();
    expect(a.contacts).toEqual([b]);
    b.destroy();
    expect(a.contacts).toEqual([]);
    expect(scene.collisions.capture().contacts).toEqual([]);
    expect((scene.collisions as unknown as { bodies: unknown[] }).bodies).toEqual([]);
  });
});

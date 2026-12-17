// OPT-07: a snapshot that shares unchanged records with the previous one holds exactly the data of
// a full one, and no snapshot changes after it was taken.
import { describe, expect, it } from 'vitest';
import { GameObject } from '../src/objects/game-object';
import { MapTile } from '../src/objects/map-file';
import { behaviors } from '../src/behaviors';
import { Vector2 } from '../src/math';
import { Random } from '../src/random';
import type { SceneSnapshot } from '../src/scene';
import { isEncodedAs, encode, sameJson } from '../src/serialize';
import { testScene } from './helpers';

class Kit extends GameObject {
  static override hitbox = { type: 'circle' as const, radius: 4 };
  static override collision = { layer: 'kit', mask: ['kit'] };
  static override behaviors = [
    behaviors.sineWave({ property: 'alpha', amplitude: 0.2, period: 1 }),
  ];
  hp = 10;
  maybe: number | undefined;
  target: GameObject | undefined;
  aim = new Vector2(1, 0);
  bag: unknown[] = ['rope', { gold: 2, gems: [1, 2] }];
  cooldowns = new Map<string, number>([['dash', 0]]);
  seen = new Set<number>([1]);
  extra: Record<string, unknown> = { a: 1, b: { c: 2 } };
  callback = () => {};
}
class Wall extends GameObject {
  static override hitbox = { type: 'box' as const, width: 10, height: 10 };
  hp = 3;
}
class Picky extends Wall {
  static override serialize = ['hp', 'hp', 'missing'];
}

const VALUES = [0, -0, NaN, 1.5, 'x', '', null, undefined, true, [], {}, [1, [2]], { $ref: 3 }];

/** One random change, or none, to one object. */
function mutate(scene: ReturnType<typeof testScene>, random: Random): void {
  const kits = scene.objects.filter((o) => o instanceof Kit);
  const all = scene.objects;
  const kit = kits[random.int(0, kits.length - 1)];
  if (!kit) return void scene.spawn(Kit);
  const any = all[random.int(0, all.length - 1)]!;
  const value = VALUES[random.int(0, VALUES.length - 1)];
  const changes: (() => unknown)[] = [
    () => (any.x += 1),
    () => (any.y = random.chance(0.5) ? 0 : -0),
    () => (any.alpha = random.next()),
    () => (any.visible = !any.visible),
    () => any.scale.set(2, 1),
    () => (any.sortOffset = random.chance(0.5) ? undefined : 4),
    () => (any.elevation = random.int(0, 1)),
    () => any.tags.add(`t${random.int(0, 3)}`),
    () => any.tags.delete('t1'),
    () => any.velocity.set(random.int(-1, 1) * 60, 0),
    () => (any.hitbox = { type: 'circle', radius: random.int(1, 3) }),
    () => (any.collision.mask = ['kit', 'wall']),
    () => (kit.hp = random.int(0, 2)),
    () => (kit.maybe = random.chance(0.5) ? undefined : 1),
    () => (kit.target = random.chance(0.5) ? any : undefined),
    () => kit.aim.set(random.int(0, 1), 1),
    () => kit.bag.push(value),
    () => kit.bag.pop(),
    () => (kit.bag[0] = value),
    () => kit.cooldowns.set(`c${random.int(0, 2)}`, random.int(0, 1)),
    () => kit.cooldowns.delete('dash'),
    () => kit.seen.add(random.int(0, 4)),
    () => (kit.extra[`k${random.int(0, 3)}`] = value),
    () => delete kit.extra[`k${random.int(0, 3)}`],
    // Same fields in another order.
    () => (kit.extra = Object.fromEntries(Object.entries(kit.extra).reverse())),
    () => ((kit as unknown as Record<string, unknown>)[`late${random.int(0, 2)}`] = value),
    () => (kit.behaviors[0]!.enabled = !kit.behaviors[0]!.enabled),
    () => scene.spawn([Kit, Wall, Picky][random.int(0, 2)]!, { x: random.int(0, 200) }),
    () => all.length > 4 && any.destroy(),
    () => {},
  ];
  changes[random.int(0, changes.length - 1)]!();
}

const data = (snapshot: SceneSnapshot) => ({ ...snapshot, memory: undefined });

function freeze(value: unknown): void {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return;
  Object.freeze(value);
  Object.values(value).forEach(freeze);
}

describe('snapshots that share unchanged records', () => {
  // Two scenes live the same random run: one restores full snapshots, the other shared ones.
  it.each(['a', 'b', 'c', 'd', 'e', 'f'])('equal full ones over a random run (seed %s)', (seed) => {
    const worlds = [false, true].map((sharing) => {
      const scene = testScene();
      for (let i = 0; i < 4; i++) scene.spawn(Kit, { x: i * 20 });
      for (let i = 0; i < 4; i++) scene.spawn(Wall, { x: i * 20, y: 50 });
      scene.spawn(MapTile, { tile: 2 });
      return { scene, sharing, random: new Random(seed), kept: [] as SceneSnapshot[] };
    });
    const script = new Random(`${seed}:script`);
    let last: SceneSnapshot | undefined;
    let shared = 0;
    const texts: string[] = [];
    for (let step = 0; step < 500; step++) {
      const changes = script.int(0, 3);
      const back = script.chance(0.15) ? script.int(0, 11) : undefined;
      const [full, next] = worlds.map(({ scene, sharing, random, kept }) => {
        for (let i = 0; i < changes; i++) mutate(scene, random);
        scene.tick();
        const snapshot = scene.snapshot(sharing ? last : undefined);
        kept.push(snapshot);
        if (kept.length > 12) kept.shift();
        return snapshot;
      }) as [SceneSnapshot, SceneSnapshot];
      // toStrictEqual tells -0 from 0 and an undefined field from a missing one.
      expect(data(next)).toStrictEqual(data(full));
      expect(JSON.stringify(data(next))).toBe(JSON.stringify(data(full)));
      shared += next.objects.filter((o) => last?.objects.includes(o)).length;
      texts.push(JSON.stringify(data(full)));
      // Writing to a saved record would throw from here on.
      freeze(next.objects);
      last = next;
      if (back === undefined || back >= worlds[0]!.kept.length) continue;
      for (const world of worlds) world.scene.restore(world.kept[back]!);
      if (script.chance(0.5)) last = worlds[1]!.kept[back];
    }
    const kept = worlds[1]!.kept.map((s) => JSON.stringify(data(s)));
    expect(kept).toEqual(texts.slice(-kept.length));
    expect(shared).toBeGreaterThan(100);
  });

  it('gives the same record back for an object that did not change', () => {
    const scene = testScene();
    const still = scene.spawn(Wall);
    const mover = scene.spawn(Wall, { x: 40 });
    const first = scene.snapshot();
    mover.x++;
    const second = scene.snapshot(first);
    expect(second.objects[0]).toBe(first.objects[0]);
    expect(second.objects[1]).not.toBe(first.objects[1]);
    expect(second.objects[1]!.data).toBe(first.objects[1]!.data);
    still.hp--;
    expect(scene.snapshot(second).objects[0]!.data).toEqual({ hp: 2 });
  });
});

describe('comparing without a copy', () => {
  it('says an encoding is current only when encoding again gives it', () => {
    for (const a of VALUES)
      for (const b of VALUES)
        if (isEncodedAs(a, encode(b))) expect(encode(a)).toStrictEqual(encode(b));
    // eslint-disable-next-line no-sparse-arrays
    expect(isEncodedAs([1, , 2], encode([1, null, 2]))).toBe(false);
  });

  it('says a JSON copy is current only when copying again gives it', () => {
    const copy = (v: unknown) => JSON.parse(JSON.stringify(v)) as unknown;
    const maps = [
      { tiles: [1, 2], heights: undefined },
      { tiles: [1, 2], solid: [] },
      { tiles: [1, 3], solid: [] },
      { solid: [], tiles: [1, 2] },
      { tiles: [1, NaN], solid: [] },
      { when: new Date(0) },
    ];
    for (const a of maps)
      for (const b of maps)
        if (sameJson(a, copy(b))) expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(sameJson(maps[0], copy(maps[0]))).toBe(true);
    expect(sameJson(maps[4], copy(maps[4]))).toBe(false);
  });
});

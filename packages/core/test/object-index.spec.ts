// OPT-05: find(), findAll() and byId() answer what a look at every object answers, in spawn order.
import { describe, expect, it } from 'vitest';
import { GameObject } from '../src/objects/game-object';
import { Random } from '../src/random';
import { stamp } from '../src/registry';
import { testScene } from './helpers';

class Enemy extends GameObject {
  static override tags = ['hostile'];
}
class Boss extends Enemy {}
class Coin extends GameObject {}

const TAGS = ['hostile', 'red', 'Coin'];
const SEARCHES = [...TAGS, 'Enemy', 'Boss', 'Nobody', Enemy, Boss, GameObject];

describe('searching a scene', () => {
  it('answers like a scan through spawns, destroys, tag changes and restores', () => {
    const random = new Random(3);
    const scene = testScene();
    const check = () => {
      for (const what of SEARCHES) {
        const scan = scene.objects.filter((o) => o.alive && o.is(what as string));
        expect(scene.findAll(what)).toEqual(scan);
        expect(scene.find(what)).toBe(scan[0]);
      }
      for (let id = 0; id < 80; id += 7)
        expect(scene.byId(id)).toBe(scene.objects.find((o) => o.id === id));
    };
    let saved = scene.snapshot();
    for (let i = 0; i < 600; i++) {
      const any = scene.objects.length > 0 ? random.pick([...scene.objects]) : undefined;
      const what = random.next();
      if (what < 0.4) scene.spawn(random.pick([Enemy, Boss, Coin]));
      else if (what < 0.6) any?.destroy();
      else if (what < 0.75) any?.tags.add(random.pick(TAGS));
      else if (what < 0.85) any?.tags.delete(random.pick(TAGS));
      else if (what < 0.9) any?.tags.clear();
      else if (what < 0.95) saved = scene.snapshot();
      else scene.restore(saved);
      check();
    }
  });

  it('does not find an object that is being destroyed', () => {
    const scene = testScene();
    let found: unknown = 'not asked';
    class Last extends GameObject {
      override onDestroy() {
        found = scene.find(Last);
      }
    }
    const last = scene.spawn(Last);
    expect(scene.find(Last)).toBe(last);
    last.destroy();
    expect(found).toBeUndefined();
  });

  it('gives a new list each time, safe to destroy from', () => {
    const scene = testScene();
    for (let i = 0; i < 5; i++) scene.spawn(Coin);
    for (const coin of scene.findAll('Coin')) coin.destroy();
    expect(scene.findAll('Coin')).toEqual([]);
    scene.findAll('Coin').push(new Coin());
    expect(scene.findAll('Coin')).toEqual([]);
  });

  it('asks objects that override is(), and objects given their own set of tags', () => {
    const scene = testScene();
    let hidden = false;
    class Ghost extends GameObject {
      override is(what: never) {
        return !hidden && super.is(what);
      }
    }
    scene.spawn(Ghost);
    expect(scene.findAll(Ghost)).toHaveLength(1);
    hidden = true;
    expect(scene.findAll(Ghost)).toHaveLength(0);

    const other = testScene();
    const tags = new Set<string>();
    other.spawn(GameObject, { tags });
    expect(other.find('late')).toBeUndefined();
    tags.add('late');
    expect(other.find('late')).toBeDefined();
  });

  it('follows a class that gets its name after its objects', () => {
    const scene = testScene();
    class Unnamed extends GameObject {}
    scene.spawn(Unnamed);
    expect(scene.find('Lamp')).toBeUndefined();
    stamp(Unnamed, 'Lamp', 'objects/lamp');
    expect(scene.find('Lamp')).toBeInstanceOf(Unnamed);
  });

  it('keeps the first of two objects with the same id, then the other', () => {
    const scene = testScene();
    const [a, b] = [new Coin(), new Coin()];
    a.id = b.id = 9;
    scene.add(a);
    scene.add(b);
    expect(scene.byId(9)).toBe(a);
    a.destroy();
    expect(scene.byId(9)).toBe(b);
  });
});

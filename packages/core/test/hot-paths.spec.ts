import { describe, expect, it } from 'vitest';
import { GameObject } from '../src/objects/game-object';
import { stamp } from '../src/registry';
import { Scene } from '../src/scene';
import { testScene } from './helpers';

class Animal extends GameObject {}
class Dog extends Animal {}

describe('GameObject.is', () => {
  it('matches the class, its parents, tags and constructors, and nothing else', () => {
    const scene = testScene();
    const dog = scene.spawn(Dog);
    dog.tags.add('pet');
    expect(dog.is('Dog')).toBe(true);
    expect(dog.is('Animal')).toBe(true);
    expect(dog.is('pet')).toBe(true);
    expect(dog.is(Animal)).toBe(true);
    expect(dog.is('GameObject')).toBe(false);
    expect(dog.is('Cat')).toBe(false);
    expect(scene.spawn(Animal).is('Dog')).toBe(false);
  });

  it('follows a class stamped with a new name after it was first asked', () => {
    const scene = testScene();
    class Plain extends GameObject {}
    const plain = scene.spawn(Plain);
    expect(plain.is('Lantern')).toBe(false);
    stamp(Plain, 'Lantern', 'objects/lantern');
    expect(plain.is('Lantern')).toBe(true);
  });
});

describe('Scene.step', () => {
  it('steps the objects of the step start: those spawned during it wait for the next', () => {
    const steps: string[] = [];
    class Spawner extends GameObject {
      override update(): void {
        steps.push('spawner');
        if (steps.length === 1) this.scene.spawn(Child);
      }
    }
    class Child extends GameObject {
      override update(): void {
        steps.push('child');
      }
    }
    const scene = testScene();
    scene.spawn(Spawner);
    scene.tick();
    expect(steps).toEqual(['spawner']);
    scene.tick();
    expect(steps).toEqual(['spawner', 'spawner', 'child']);
  });

  it('skips an object destroyed earlier in the same step', () => {
    const steps: string[] = [];
    class Killer extends GameObject {
      victim: GameObject | undefined;
      override update(): void {
        this.victim?.destroy();
      }
    }
    class Victim extends GameObject {
      override update(): void {
        steps.push('victim');
      }
    }
    const scene = testScene();
    const killer = scene.spawn(Killer);
    killer.victim = scene.spawn(Victim);
    scene.tick(2);
    expect(steps).toEqual([]);
  });

  it('keeps each camera position of the previous step for interpolation', () => {
    const scene = testScene();
    scene.camera.x = 10;
    scene.tick();
    scene.camera.x = 30;
    scene.tick();
    const prev = (scene as unknown as { cameraPrev: { x: number }[] }).cameraPrev;
    expect(prev[0]?.x).toBe(30);
  });
});

describe('Scene.cachedLayers', () => {
  it('refuses a cached layer that the scene does not declare', () => {
    class Cached extends Scene {
      static override layers = ['board', 'main'];
      static override cachedLayers = ['bord'];
    }
    expect(() => testScene(Cached)).toThrow(/caches the layer "bord".*Did you mean "board"\?/);
  });

  it('caches nothing by default', () => {
    const scene = testScene();
    expect(scene.layer('main').isCachedAsTexture).toBe(false);
    scene.refreshLayer('main');
  });
});

describe('encode', () => {
  it('gives the same text as before its loops: arrays, holes, objects, Maps, Sets, references', async () => {
    const { encode } = await import('../src/serialize');
    const { Vector2 } = await import('../src/math');
    const scene = testScene();
    const dog = scene.spawn(Dog);
    // eslint-disable-next-line no-sparse-arrays
    const holes = [1, , 3];
    const value = {
      n: 1,
      s: 'a',
      list: [1, 'b', null, undefined, dog, new Vector2(2, 3), () => 0, [4, [5]]],
      holes,
      nested: { a: { b: [true, false] }, skip: () => 0, u: undefined },
      map: new Map<unknown, unknown>([['k', [1, 2]]]),
      set: new Set([1, 2]),
    };
    const encoded = encode(value) as Record<string, unknown>;
    expect(JSON.stringify(encoded)).toBe(
      '{"n":1,"s":"a","list":[1,"b",null,null,{"$ref":1},{"$v":[2,3]},null,[4,[5]]],"holes":[1,null,3],' +
        '"nested":{"a":{"b":[true,false]}},"map":{"$map":[["k",[1,2]]]},"set":{"$set":[1,2]}}',
    );
    expect(1 in (encoded.holes as unknown[])).toBe(false);
  });
});

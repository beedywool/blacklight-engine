import { Container } from 'pixi.js';
import { GameObject } from '@blacklight/core';
import { describe, expect, test, vi } from 'vitest';
import { checkSkeleton } from '../src';
import { Skeletal } from '../src/skeletal';
import { ARM, testScene } from './helpers';

class Robot extends Skeletal {
  static override skeleton = ARM;
}
class Smooth extends Robot {
  static override blend = 200;
}

describe('SKL-01 bones, slots, skins and meshes', () => {
  test('bones follow their parents, and bone() gives their place in the scene', async () => {
    const scene = await testScene();
    const robot = scene.spawn(Robot, { x: 100, y: 100 });
    expect(robot.bone('hand')).toEqual({ x: 160, y: 80, angle: 0 });
    robot.rotation = Math.PI / 2;
    expect(robot.bone('hand').x).toBeCloseTo(120, 6);
    expect(robot.bone('hand').y).toBeCloseTo(160, 6);
    expect(robot.bone('hand').angle).toBeCloseTo(90, 6);
    expect(() => robot.bone('tail')).toThrow('has no bone "tail". It has: "root", "upper"');
  });

  test('a mirrored character mirrors its bones', async () => {
    const scene = await testScene();
    const robot = scene.spawn(Robot, { x: 100, y: 100 });
    robot.flipX = true;
    expect(robot.bone('hand')).toEqual({ x: 40, y: 80, angle: 180 });
  });

  test('slots are drawn in order, and an animation changes pictures and order', async () => {
    const scene = await testScene();
    const robot = scene.spawn(Robot);
    const widths = () =>
      robot.view.children
        .filter((c) => c.visible)
        .map((c) => (c as never as { texture: { orig: { width: number } } }).texture.orig.width);
    expect(widths()).toEqual([20, 30, 10]);
    robot.play('cut');
    scene.tick(2);
    expect(widths()).toEqual([20, 30, 12]);
    scene.tick(6);
    expect(widths()).toEqual([30, 12, 20]);
  });

  test('skins go over the default one; show() wins over the animation', async () => {
    const scene = await testScene();
    const robot = scene.spawn(Robot);
    const hand = () =>
      (robot.view.children[2] as never as { texture: { orig: { width: number } } }).texture.orig
        .width;
    robot.wear('gloves');
    expect([robot.skins, hand()]).toEqual([['gloves'], 12]);
    robot.show('hand', 'open');
    expect(hand()).toBe(12);
    robot.wear();
    robot.show('hand');
    expect(hand()).toBe(10);
    expect(() => robot.wear('hat')).toThrow('has no skin "hat". It has: "default", "gloves"');
    expect(() => robot.show('hand', 'hook')).toThrow('has no "hook". It has: "fist", "open"');
  });

  test('a mesh is bent by its bones', async () => {
    class Sleeve extends Skeletal {
      static override skeleton = {
        image: 'arm',
        parts: ARM.parts,
        bones: ARM.bones,
        slots: [{ name: 'arm', bone: 'upper', attachment: 'arm' }],
        skins: {
          default: {
            arm: {
              arm: {
                type: 'mesh',
                vertices: [0, -20, 30, -20, 60, -20],
                uvs: [0, 0, 0.5, 0, 1, 0],
                triangles: [0, 1, 2],
                weights: [
                  ['upper', 1],
                  ['upper', 1, 'lower', 1],
                  ['lower', 1],
                ],
              },
            },
          },
        },
        animations: {
          bend: { duration: 100, bones: { lower: { rotate: [{ at: 0, value: 90 }] } } },
        },
      };
    }
    const scene = await testScene();
    const sleeve = scene.spawn(Sleeve);
    const mesh = sleeve.view.children[0] as never as {
      geometry: { positions: Float32Array };
    };
    const at = [...mesh.geometry.positions].map((v) => Math.round(v * 100) / 100 + 0);
    expect(at).toEqual([0, -20, 30, -20, 30, 10]);
  });

  test('the hitbox is the character at rest, whatever it plays', async () => {
    const scene = await testScene();
    const robot = scene.spawn(Robot, { x: 100, y: 100 });
    const box = { kind: 'box', rect: { x: 90, y: 75, width: 75, height: 45 } };
    expect(robot.worldShape()).toEqual(box);
    robot.play('raise');
    scene.tick(20);
    expect(robot.worldShape()).toEqual(box);
  });

  test('says what is wrong in a file', () => {
    expect(checkSkeleton(ARM)).toEqual([]);
    const broken = {
      ...ARM,
      bones: [{ name: 'a', parent: 'b' }, { name: 'b' }],
      animations: { x: { duration: 10, bones: { c: {} }, next: 'y' } },
    };
    expect(checkSkeleton(broken)).toContain(
      'Bone "a" comes before its parent "b": put parents first.',
    );
    expect(checkSkeleton(broken)).toContain(
      'Animation "x": it moves a bone "c" that does not exist.',
    );
    class Broken extends Skeletal {
      static override skeleton = broken;
    }
    expect(() => new Broken()).toThrow('Broken: this skeleton cannot be played.');
  });
});

describe('SKL-02 animations', () => {
  test('plays, fires events once, ends once', async () => {
    const scene = await testScene();
    const robot = scene.spawn(Robot);
    expect(robot.animation).toBe('idle');
    const said: string[] = [];
    for (const event of ['start', 'half', 'top'])
      robot.onFrame(event, (e) => said.push(`${e.event} ${e.time}`));
    robot.onEnd((name) => said.push(`end ${name}`));
    robot.play('raise');
    scene.tick(16);
    expect(said).toEqual(['start 0', 'half 250']);
    expect(robot.bone('hand').angle).toBeCloseTo(-45, 4);
    scene.tick(60);
    expect(said).toEqual(['start 0', 'half 250', 'top 500', 'end raise']);
    expect(robot.bone('hand').angle).toBeCloseTo(-90, 6);
  });

  test('events of a loop fire at each turn', async () => {
    const scene = await testScene();
    const robot = scene.spawn(Robot);
    const step = vi.fn();
    robot.onFrame('step', step);
    robot.play('walk');
    scene.tick(1 + 24 * 3);
    expect(step).toHaveBeenCalledTimes(3);
    robot.play('walk', { speed: 2 });
    scene.tick(24);
    expect(step).toHaveBeenCalledTimes(5);
  });

  test('next and queue', async () => {
    const scene = await testScene();
    const robot = scene.spawn(Robot);
    robot.play('cut');
    scene.tick(20);
    expect(robot.animation).toBe('idle');
    robot.play('raise').queue('walk').queue('idle');
    scene.tick(32);
    expect(robot.animation).toBe('walk');
    scene.tick(25);
    expect(robot.animation).toBe('idle');
  });

  test('blends from where it is, also in the middle of a blend', async () => {
    const scene = await testScene();
    const robot = scene.spawn(Smooth);
    robot.play('raise');
    scene.tick(60);
    robot.play('idle');
    const angles: number[] = [];
    for (let i = 0; i < 6; i++) {
      scene.tick();
      angles.push(robot.bone('hand').angle);
    }
    robot.play('raise', { restart: true });
    for (let i = 0; i < 40; i++) {
      scene.tick();
      angles.push(robot.bone('hand').angle);
    }
    expect(angles[0]).toBeCloseTo(-90, 6);
    const jumps = angles.slice(1).map((angle, i) => Math.abs(angle - angles[i]!));
    expect(Math.max(...jumps)).toBeLessThan(14);
    expect(angles.at(-1)).toBeCloseTo(-90, 3);
  });

  test('a higher layer moves only the bones it has keys for, and leaves with stop()', async () => {
    const scene = await testScene();
    const robot = scene.spawn(Robot);
    robot.play('walk').play('raise', { layer: 1 });
    scene.tick(60);
    expect(robot.animation).toBe('walk');
    expect(robot.bone('hand').angle).toBeCloseTo(-90, 6);
    expect(robot.bone('root').y).toBeLessThan(0);
    robot.stop({ layer: 1 });
    scene.tick();
    expect(robot.bone('hand').angle).toBeCloseTo(0, 6);
  });

  test('a wrong name says what there is', async () => {
    const scene = await testScene();
    const robot = scene.spawn(Robot);
    expect(() => robot.play('fly')).toThrow('no animation "fly". It has: "idle", "raise"');
    expect(() => robot.play('walk', { speed: -1 })).toThrow('cannot play at speed -1');
  });

  test('a saved state plays on exactly as it would have', async () => {
    const scene = await testScene();
    const target = scene.spawn(GameObject, { x: 50, y: 50 });
    const robot = scene.spawn(Smooth);
    robot.play('raise').play('walk', { layer: 2 }).aim('hand', target, 0.5);
    robot.wear('gloves');
    scene.tick(10);
    robot.play('idle');
    scene.tick(5);
    const saved = JSON.parse(JSON.stringify({ ...scene.snapshot(), memory: undefined }));
    const after = () => {
      const places: unknown[] = [];
      for (let i = 0; i < 30; i++) {
        scene.tick();
        places.push(robot.bone('hand'));
      }
      return places;
    };
    const first = after();
    robot.wear();
    robot.aim('hand', null);
    scene.restore(saved);
    expect(after()).toEqual(first);
    expect(robot.skins).toEqual(['gloves']);
  });
});

describe('SKL-04 aims and attachments', () => {
  test('a bone turns to a point of the scene, mirrored or not', async () => {
    const scene = await testScene();
    const robot = scene.spawn(Robot, { x: 100, y: 100 });
    robot.aim('hand', { x: 160, y: 300 });
    scene.tick();
    expect(robot.bone('hand').angle).toBeCloseTo(90, 6);
    robot.flipX = true;
    robot.aim('hand', { x: 40, y: -300 });
    scene.tick();
    expect(robot.bone('hand').angle).toBeCloseTo(-90, 6);
    robot.aim('hand', null);
    scene.tick();
    expect(robot.bone('hand').angle).toBeCloseTo(180, 6);
  });

  test('two bones bend to reach a point, on the side the file gives', async () => {
    const scene = await testScene();
    const robot = scene.spawn(Robot, { x: 100, y: 100 });
    for (const flip of [false, true]) {
      robot.flipX = flip;
      const side = flip ? -1 : 1;
      robot.aim('lower', { x: 100 + 40 * side, y: 80 });
      scene.tick();
      expect(robot.bone('hand').x).toBeCloseTo(100 + 40 * side, 6);
      expect(robot.bone('hand').y).toBeCloseTo(80, 6);
      expect(robot.bone('lower').y).toBeGreaterThan(90);
    }
    robot.aim('lower', { x: -400, y: 80 });
    scene.tick();
    expect(robot.bone('hand').x).toBeCloseTo(40, 6);
  });

  test('a game object held by a bone follows it, with its hitbox', async () => {
    class Sword extends GameObject {
      static override hitbox = { type: 'box' as const, x: 0, y: -2, width: 40, height: 4 };
    }
    const scene = await testScene();
    const robot = scene.spawn(Robot, { x: 100, y: 100 });
    const sword = scene.spawn(Sword);
    const hat = new Container();
    robot.attach('hand', sword, { above: 'body' }).attach('root', hat);
    expect(robot.view.children.indexOf(sword)).toBe(1);
    expect(hat.parent!.parent).toBe(robot.view);
    expect(sword.worldShape()).toEqual({
      kind: 'box',
      rect: { x: 160, y: 78, width: 40, height: 4 },
    });
    robot.flipX = true;
    expect(sword.sceneTransform().x).toBeCloseTo(40, 6);
    const points = sword.worldShape() as { rect?: { x: number } };
    expect(points.rect?.x ?? 0).toBeCloseTo(0, 6);
    robot.detach(sword).detach(hat);
    expect([sword.parent, hat.parent]).toEqual([null, null]);
  });

  test('the box of a blade hits only while the animation shows it', async () => {
    class Enemy extends GameObject {
      static override hitbox = { type: 'box' as const, x: 0, y: 0, width: 10, height: 10 };
    }
    const scene = await testScene();
    const robot = scene.spawn(Robot, { x: 100, y: 100 });
    const enemy = scene.spawn(Enemy, { x: 190, y: 76 });
    robot.play('cut');
    const hits: boolean[] = [];
    for (let i = 0; i < 18; i++) {
      scene.tick();
      hits.push(robot.hits('blade', enemy));
    }
    expect(hits.indexOf(true)).toBe(6);
    expect(hits.filter(Boolean)).toHaveLength(6);
  });
});

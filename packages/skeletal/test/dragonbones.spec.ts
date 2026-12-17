import { describe, expect, test } from 'vitest';
import { checkSkeleton, importDragonBones } from '../src';
import { attachmentOf, restPose, samplePose, solve } from '../src/pose';
import { prepare } from '../src/skeleton';

// Written for the test, in the shape DragonBones exports.
const TEX = {
  imagePath: 'hero_tex.png',
  SubTexture: [
    { name: 'body', x: 0, y: 0, width: 20, height: 40 },
    {
      name: 'arm',
      x: 20,
      y: 0,
      width: 30,
      height: 10,
      frameX: -2,
      frameY: -1,
      frameWidth: 34,
      frameHeight: 12,
    },
    { name: 'gun', x: 50, y: 0, width: 16, height: 8, rotated: true },
    { name: 'other', x: 90, y: 0, width: 5, height: 5 },
  ],
};
const frames = (...list: object[]) => list;
const SKE = {
  version: '5.5',
  compatibleVersion: '5.5',
  frameRate: 25,
  armature: [
    {
      name: 'hero',
      frameRate: 25,
      // The child comes first: the importer puts parents first.
      bone: [
        { name: 'arm', parent: 'root', length: 30, transform: { x: 5, y: -10, skX: 90, skY: 90 } },
        { name: 'root' },
        { name: 'fore', parent: 'arm', length: 20, transform: { x: 30 } },
        { name: 'goal', parent: 'root', transform: { x: 20, y: 10 } },
      ],
      slot: [
        { name: 'body', parent: 'root', color: { rM: 50 } },
        { name: 'arm', parent: 'arm' },
        { name: 'hand', parent: 'fore', displayIndex: 1 },
      ],
      ik: [{ name: 'ik', bone: 'fore', target: 'goal', chain: 1, bendPositive: false }],
      skin: [
        {
          name: '',
          slot: [
            { name: 'body', display: [{ name: 'body', pivot: { x: 0.5, y: 1 } }] },
            {
              name: 'arm',
              display: [
                {
                  type: 'mesh',
                  name: 'arm',
                  vertices: [0, 0, 10, 0, 0, 10],
                  uvs: [0, 0, 1, 0, 0, 1],
                  triangles: [0, 1, 2],
                  weights: [1, 0, 1, 2, 0, 0.5, 2, 0.5, 1, 2, 1],
                  slotPose: [1, 0, 0, 1, 5, 0],
                  bonePose: [0, 1, 0, 0, 1, 5, 0, 2, 1, 0, 0, 1, 15, 0],
                },
              ],
            },
            {
              name: 'hand',
              display: [
                { name: 'body' },
                { type: 'armature', name: 'gunman', transform: { x: 3 } },
              ],
            },
          ],
        },
      ],
      animation: [
        {
          name: 'spin',
          duration: 50,
          playTimes: 0,
          bone: [
            {
              name: 'goal',
              rotateFrame: frames(
                { duration: 25, tweenEasing: 0, rotate: 170 },
                { duration: 25, clockwise: 1, rotate: -170 },
                { duration: 0, rotate: -160 },
              ),
              translateFrame: frames(
                { duration: 25, curve: [0.1, 0, 0.2, 0.5, 0.5, 0.5, 0.6, 0.5, 0.8, 1, 1, 1], x: 0 },
                { duration: 25, x: 10 },
              ),
            },
          ],
          slot: [
            {
              name: 'hand',
              displayFrame: frames({ duration: 10, value: 1 }, { duration: 40, value: -1 }),
            },
            {
              name: 'body',
              colorFrame: frames(
                { duration: 50, tweenEasing: 0, value: { aM: 100 } },
                { value: { aM: 0 } },
              ),
            },
          ],
          ffd: [
            {
              name: 'arm',
              slot: 'arm',
              frame: frames(
                { duration: 25, tweenEasing: 0 },
                { duration: 25, offset: 2, vertices: [4] },
              ),
            },
          ],
          zOrder: { frame: frames({ duration: 25 }, { duration: 25, zOrder: [0, 2] }) },
          frame: frames(
            { duration: 25 },
            { duration: 25, events: [{ name: 'turn' }], sound: 'whoosh' },
          ),
        },
      ],
    },
    {
      name: 'gunman',
      bone: [{ name: 'root' }],
      slot: [{ name: 'g', parent: 'root' }],
      skin: [{ slot: [{ name: 'g', display: [{ name: 'gun' }] }] }],
      animation: [],
    },
  ],
};

describe('SKL-03 import from DragonBones', () => {
  const warnings: string[] = [];
  const file = importDragonBones(SKE, TEX, { warn: (w) => warnings.push(w) });

  test('gives a skeleton that can be played, without what it does not use', () => {
    expect(warnings).toEqual([]);
    expect(checkSkeleton(file)).toEqual([]);
    expect(file.image).toBe('./hero_tex.png');
    expect(Object.keys(file.parts)).toEqual(['body', 'arm', 'gun']);
    expect(file.parts.arm!.trim).toEqual({ x: 2, y: 1, width: 34, height: 12 });
    expect(file.bones.map((b) => b.name)).toEqual([
      'root',
      'arm',
      'fore',
      'goal',
      'hand/gunman',
      'hand/gunman/root',
    ]);
    expect(file.bones[1]).toEqual({
      name: 'arm',
      parent: 'root',
      length: 30,
      x: 5,
      y: -10,
      rotation: 90,
    });
    expect(file.slots[0]).toMatchObject({ color: '#80ffff', attachment: 'body' });
    expect(file.aims).toEqual([{ bone: 'fore', target: 'goal', reach: true, bend: 'right' }]);
  });

  test('turns go by the way asked, curves of several pieces become keys', () => {
    const { rotate, move } = file.animations!.spin!.bones!.goal!;
    expect(rotate).toEqual([
      { at: 0, value: 170 },
      { at: 1000, value: 190, ease: 'hold' },
      { at: 2000, value: 200 },
    ]);
    expect(move).toEqual([
      { at: 0, x: 0, y: 0, ease: [0.2, 0, 0.4, 1] },
      { at: 500, x: 5, y: 0, ease: [0.2, 0, 0.6, 1] },
      { at: 1000, x: 10, y: 0 },
    ]);
  });

  test('a character inside another is drawn while its slot shows it', () => {
    const skeleton = prepare(file);
    const inner = skeleton.slots.get('hand/gunman/g')!;
    const pose = restPose(skeleton);
    expect(attachmentOf(skeleton, [], inner, pose.shown)?.name).toBe('gun');
    samplePose(skeleton, file.animations!.spin!, 500, pose);
    expect(attachmentOf(skeleton, [], inner, pose.shown)).toBeUndefined();
  });

  test('colors, meshes, order and events', () => {
    const spin = file.animations!.spin!;
    expect(spin.slots!.body!.color).toEqual([
      { at: 0, color: '#ffffff', alpha: 1 },
      { at: 2000, color: '#ffffff', alpha: 0 },
    ]);
    expect(spin.deform!.arm!.arm![1]).toMatchObject({ at: 1000, offsets: [0, 0, 4, 0, 0, 0] });
    expect(spin.order![1]!.slots).toEqual(['arm', 'hand', 'hand/gunman/g', 'body']);
    expect(spin.events).toEqual([
      { at: 1000, name: 'turn' },
      { at: 1000, name: 'whoosh' },
    ]);
  });

  test('the arm reaches its goal', () => {
    const skeleton = prepare(file);
    const pose = restPose(skeleton);
    const world = new Float64Array(skeleton.parents.length * 6);
    solve(skeleton, pose, world);
    const fore = skeleton.bones.get('fore')! * 6;
    expect(world[fore + 4]! + world[fore]! * 20).toBeCloseTo(20, 6);
    expect(world[fore + 5]! + world[fore + 1]! * 20).toBeCloseTo(10, 6);
  });

  test('refuses what it cannot read, and says what to do', () => {
    expect(() => importDragonBones(TEX as never, SKE as never)).toThrow(
      'Give the _ske.json file first',
    );
    expect(() => importDragonBones({ ...SKE, compatibleVersion: '4.5' }, TEX)).toThrow(
      'format 4.5. Export it again with data version 5.5',
    );
    expect(() => importDragonBones(SKE, TEX, { armature: 'dog' })).toThrow(
      'no character "dog". It has: "hero", "gunman"',
    );
  });
});

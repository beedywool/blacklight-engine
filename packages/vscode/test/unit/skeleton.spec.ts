// SKL-04: what the skeleton preview reads, and its schema.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import schema from '../../../skeletal/schema/skeleton.schema.json';
import robot from '../../../../docs/examples/concepts/skeletal/objects/robot/robot.skeleton.json';
import { validate, type Schema } from '../../../cli/src/json-schema';
import { readSkeleton } from '../../src/core/skeleton';

const SKE = {
  compatibleVersion: '5.5',
  armature: ['a', 'b'].map((name) => ({
    name,
    bone: [{ name: 'root' }],
    slot: [{ name: 's', parent: 'root' }],
    skin: [{ slot: [{ name: 's', display: [{ name: 'p' }] }] }],
    animation: [],
  })),
};

describe('skeleton preview', () => {
  it('reads a skeleton that its schema accepts', () => {
    expect(readSkeleton('robot.skeleton.json', JSON.stringify(robot)).skeleton).toEqual(robot);
    expect(validate(robot, schema as Schema)).toEqual([]);
    expect(validate({ ...robot, bonez: [] }, schema as Schema)).not.toEqual([]);
  });

  it('says what is wrong', () => {
    expect(() => readSkeleton('x.skeleton.json', '[]')).toThrow('A skeleton is a JSON object');
    expect(() => readSkeleton('x.skeleton.json', '{"bones":[]}')).toThrow('has no "image"');
  });

  it('reads a DragonBones export with the texture next to it, and any of its characters', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bl-skeleton-'));
    const path = join(dir, 'x_ske.json');
    const text = JSON.stringify(SKE);
    expect(() => readSkeleton(path, text)).toThrow('x_tex.json is missing');
    writeFileSync(
      join(dir, 'x_tex.json'),
      JSON.stringify({
        imagePath: 'x_tex.png',
        SubTexture: [{ name: 'p', x: 0, y: 0, width: 8, height: 8 }],
      }),
    );
    expect(readSkeleton(path, text)).toMatchObject({ characters: ['a', 'b'], character: 'a' });
    expect(readSkeleton(path, text, 'b').character).toBe('b');
    expect(readSkeleton(path, text, 'gone').character).toBe('a');
  });
});

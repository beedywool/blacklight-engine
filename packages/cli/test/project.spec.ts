import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildAtlases, pack, pngSize } from '../src/atlas';
import { prepareImage, transcoderFiles, withoutEval } from '../src/compress';
import { editorMaps } from '../src/editor-maps';
import { scanAnimations, scanAssets, scanObjects, scanScenes, typesFile } from '../src/project';
import { manifestModule } from '../src/vite';

function png(width: number, height: number, color: [number, number, number, number]): Buffer {
  const image = new PNG({ width, height });
  for (let i = 0; i < width * height; i++) image.data.set(color, i * 4);
  return PNG.sync.write(image);
}

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'blacklight-project-'));
  const file = (path: string, content: string | Buffer) => {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  file('game.config.ts', 'export default {};');
  file('scenes/level/level.scene.ts', '');
  file('scenes/level/objects/shadow/shadow.object.ts', '');
  file('scenes/level/assets/hit.wav', 'x');
  file('objects/big-hero/big-hero.object.ts', '');
  file(
    'objects/big-hero/big-hero.anim.json',
    JSON.stringify({ animations: { idle: {}, run: {} } }),
  );
  file(
    'objects/big-hero/big-hero.aseprite.json',
    JSON.stringify({ frames: [], meta: { frameTags: [{ name: 'jump' }] } }),
  );
  file('objects/big-hero/big-hero.png', png(4, 4, [255, 0, 0, 255]));
  file('assets/coin.png', png(2, 2, [0, 255, 0, 255]));
  file('assets/notes.md', 'not an asset');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('project scan', () => {
  it('finds assets, scenes, objects and animation names', () => {
    expect(scanAssets(root)).toEqual([
      'assets/coin.png',
      'objects/big-hero/big-hero.aseprite.json',
      'objects/big-hero/big-hero.png',
      'scenes/level/assets/hit.wav',
    ]);
    expect(scanScenes(root)).toEqual(['level']);
    expect(scanObjects(root)).toEqual(['BigHero', 'Shadow']);
    expect(scanAnimations(root)).toEqual(['idle', 'jump', 'run']);
  });

  it('knows the animations of skeletons, which are modules and not assets', () => {
    const dir = join(root, 'objects/big-hero');
    writeFileSync(
      join(dir, 'a.skeleton.json'),
      JSON.stringify({ bones: [], animations: { fly: {} } }),
    );
    const animation = [{ name: 'swim' }];
    writeFileSync(join(dir, 'b_ske.json'), JSON.stringify({ armature: [{ animation }] }));
    writeFileSync(join(dir, 'b_tex.json'), '{}');
    expect(scanAnimations(root)).toEqual(['fly', 'idle', 'jump', 'run', 'swim']);
    expect(Object.keys(scanAssets(root)).join()).not.toMatch(/skeleton|_ske|_tex/);
  });

  it('writes the Register types', () => {
    const types = typesFile(root, ['jump', 'left']);
    expect(types).toContain('scenes: "level";');
    expect(types).toContain('objects: "BigHero" | "Shadow";');
    expect(types).toContain('actions: "jump" | "left";');
    expect(types).toContain('"coin"');
  });
});

describe('atlases', () => {
  it('packs on shelves and opens new pages', () => {
    const { placements, pages } = pack(
      [
        { id: 'a', width: 70, height: 60 },
        { id: 'b', width: 70, height: 30 },
        { id: 'c', width: 70, height: 60 },
      ],
      128,
      2,
    );
    expect(pages).toHaveLength(2);
    expect(placements.find((p) => p.id === 'a')).toEqual({ id: 'a', page: 0, x: 2, y: 2 });
    expect(() => pack([{ id: 'big', width: 200, height: 10 }], 128)).toThrow(/does not fit/);
  });

  it('copies pixels and extrudes edges', () => {
    const { pages, frames } = buildAtlases(
      [{ id: 'red', data: png(2, 2, [255, 0, 0, 255]) }],
      64,
      2,
    );
    const page = PNG.sync.read(pages[0]!);
    const [x, y] = frames.get('red')!.frame;
    expect([...page.data.subarray((y * page.width + x) * 4, (y * page.width + x) * 4 + 4)]).toEqual(
      [255, 0, 0, 255],
    );
    expect(page.data[0]).toBe(255); // corner of the padding holds the extruded edge
    expect(pngSize(pages[0]!)).toEqual({ width: page.width, height: page.height });
  });

  it('lists packed images as atlas frames in release builds', () => {
    const dev = manifestModule(root);
    expect(dev).toContain('"assets/coin.png": a0');
    const emitted: string[] = [];
    const release = manifestModule(root, (name) => {
      emitted.push(name);
      return 'REF';
    });
    expect(emitted).toEqual(['atlas-0.png']);
    expect(release).toContain('"assets/coin.png": { url: import.meta.ROLLUP_FILE_URL_REF');
    // And as a file, for the `<img>` of a portrait or an icon.
    expect(release).toContain('coin.png?url&no-inline"');
  });
});

describe('maps of other editors', () => {
  const load = (file: string) =>
    (editorMaps().load as (this: void, id: string) => { code: string } | undefined)(file);

  it('imports .ldtk and .tmj files as JSON', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bl-maps-'));
    try {
      const file = join(dir, 'world.ldtk');
      writeFileSync(file, '{"levels":[{"identifier":"It\'s \\"here\\""}]}');
      const { code } = load(file)!;
      const json = /^export default JSON\.parse\((.*)\);$/s.exec(code)![1]!;
      expect(JSON.parse(JSON.parse(json) as string)).toEqual({
        levels: [{ identifier: 'It\'s "here"' }],
      });
      expect(load(`${file}?url`)).toBeUndefined();
      expect(load(join(dir, 'town.json'))).toBeUndefined();
      writeFileSync(file, '<<<<<<< HEAD');
      expect(() => load(file)).toThrow(/world\.ldtk is not valid JSON.*conflict marks/s);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('compressed images', () => {
  it('rounds the sides up to blocks and multiplies colors by their alpha', () => {
    const png = new PNG({ width: 5, height: 1 });
    for (let x = 0; x < 5; x++) png.data.set([200, 100, 0, x === 4 ? 128 : 255], x * 4);
    const image = prepareImage(png);
    expect([image.width, image.height]).toEqual([8, 4]);
    expect([...image.data.subarray(0, 4)]).toEqual([200, 100, 0, 255]);
    // The last column and every added pixel: the edge again.
    expect([...image.data.subarray(16, 20)]).toEqual([100, 50, 0, 128]);
    expect([...image.data.subarray(8 * 4 * 3 + 28)]).toEqual([100, 50, 0, 128]);
  });

  it('ships a decoder that needs no eval', () => {
    const [js, wasm] = transcoderFiles();
    const source = js!.data.toString();
    expect(source.slice(source.indexOf('*/'))).not.toMatch(/new Function|\beval\(|new_\(Function/);
    expect(wasm!.data.subarray(0, 4).toString('latin1')).toBe('\0asm');
    expect(() => withoutEval('another version')).toThrow(/Remove `compressImages`/);
  });
});

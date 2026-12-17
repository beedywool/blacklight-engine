// `.tilemap.json` with several layers (loadTilemap) and maps from Tiled (importTiled).
import { describe, expect, it, vi } from 'vitest';
import { GameObject } from '../src/objects/game-object';
import { MapTile, loadTilemap, tilemapLayers, type TilemapFile } from '../src/objects/map-file';
import { importTiled, type TiledMapFile } from '../src/objects/tiled';
import { TilemapLayer, readTile, writeTile } from '../src/objects/tilemap';
import type { WaterZone } from '../src/objects/zones';
import { TriggerZone } from '../src/objects/zones';
import { Scene } from '../src/scene';
import schemaFile from '../schema/tilemap.schema.json';
import { mapScene } from './map-helpers';

class Door extends GameObject {
  to = '';
}
class Coin extends GameObject {
  static override hitbox = { type: 'circle' as const, radius: 4 };
}
class World extends Scene {
  static override layers = ['ground', 'main', 'roofs'];
}
const world = () => {
  const scene = mapScene(World as new () => Scene<never>);
  for (const type of [Door, Coin]) scene.game.rememberClass(type);
  return scene;
};

const FILE: TilemapFile = {
  columns: 4,
  rows: 3,
  cellWidth: 16,
  cellHeight: 16,
  tilesets: [{ image: 'town', tileWidth: 16, tileHeight: 16, solid: [2] }],
  heights: [0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  layers: [
    { type: 'tiles', name: 'ground', tiles: [1, 1, 1, 1, 1, 2, 1, 1, 1, 1, 1, 1] },
    { type: 'tiles', name: 'roofs', tiles: Array(12).fill(0), opacity: 0.5, visible: false },
    {
      type: 'objects',
      name: 'things',
      objects: [
        { id: 1, name: 'start', type: 'spawn-point', x: 24, y: 8 },
        {
          id: 2,
          name: 'door-inn',
          type: 'Door',
          shape: 'rectangle',
          x: 32,
          y: 16,
          width: 16,
          height: 8,
          angle: 90,
          properties: { to: 'inn' },
        },
        { id: 3, type: 'Coin', shape: 'rectangle', x: 0, y: 32, width: 16, height: 16 },
        { id: 4, shape: 'tile', tile: 2, x: 48, y: 0, width: 16, height: 32 },
        {
          id: 5,
          type: 'WaterZone',
          shape: 'polygon',
          x: 0,
          y: 0,
          points: [
            [0, 0],
            [40, 0],
            [40, 10],
            [10, 10],
            [10, 40],
            [0, 40],
          ],
          properties: { buoyancy: 1.2 },
        },
        { id: 6, type: 'route', shape: 'polyline', x: 5, y: 5, points: [[0, 0], [10, 0]] }, // prettier-ignore
        { id: 7, type: 'TriggerZone', shape: 'ellipse', x: 0, y: 0, width: 20, height: 20 },
      ],
    },
  ],
  properties: { music: 'town' },
};

describe('loadTilemap', () => {
  it('shows every tile layer and spawns what the game knows', () => {
    const scene = world();
    const map = loadTilemap(scene, FILE, { at: { x: 100, y: 0 } });
    expect([...map.layers.keys()]).toEqual(['ground', 'roofs']);
    expect(map.layers.get('roofs')!.parent).toBe(scene.layer('roofs'));
    expect(map.layers.get('roofs')!.alpha).toBe(0.5);
    expect(map.layers.get('roofs')!.visible).toBe(false);
    expect(scene.find('roofs')).toBe(map.layers.get('roofs'));
    expect(map.ground.isSolid(1, 1)).toBe(true);
    expect(map.area).toEqual({ x: 100, y: -8, width: 64, height: 56 });
    expect(map.properties.music).toBe('town');

    expect(map.objects).toHaveLength(7);
    expect(map.find('start')).toMatchObject({
      x: 124,
      y: 8,
      elevation: 8,
      cell: { column: 1, row: 0 },
      type: 'spawn-point',
      layer: 'things',
      hitbox: 'none',
    });
    expect(map.find('route')!.points).toEqual([
      { x: 105, y: 5 },
      { x: 115, y: 5 },
    ]);
    expect([...map.spawned.keys()]).toEqual([2, 3, 4, 5, 7]);

    const door = scene.find<Door>('door-inn')!;
    expect(door).toBeInstanceOf(Door);
    expect([door.x, door.y, door.to]).toEqual([140, 20, 'inn']);
    expect(door.rotation).toBeCloseTo(Math.PI / 2);
    expect(door.hitbox).toEqual({ type: 'box', x: -8, y: -4, width: 16, height: 8 });
    expect(door.parent).toBe(scene.layer('main'));
    // A class with its own hitbox keeps it.
    expect(scene.find('Coin')!.hitbox).toEqual(Coin.hitbox);
    const tree = map.spawned.get(4) as MapTile;
    expect(tree).toBeInstanceOf(MapTile);
    expect([tree.x, tree.y]).toEqual([156, 32]);
    expect(map.spawned.get(7)!.hitbox).toEqual({ type: 'circle', radius: 10 });

    const water = map.spawned.get(5) as WaterZone;
    expect(water.buoyancy).toBe(1.2);
    expect(water.covers({ x: 105, y: 30 })).toBe(true);
    expect(water.covers({ x: 130, y: 30 })).toBe(false); // the hollow of the L
  });

  it('gives objects to the handlers of their type, once all are known', () => {
    const scene = world();
    const seen: string[] = [];
    const map = loadTilemap(scene, FILE, {
      on: {
        'spawn-point': (object, { objects }) => {
          seen.push(`${object.name} of ${objects.length}`);
        },
        Door: (object) =>
          scene.spawn(TriggerZone, { ...object.placement, hitbox: object.hitbox, detects: 'Coin' }),
      },
    });
    expect(seen).toEqual(['start of 7']);
    expect(map.spawned.get(2)).toBeInstanceOf(TriggerZone);
    expect(scene.find('Door')).toBeUndefined();
  });

  it('only reads with `spawn: false`', () => {
    const scene = world();
    const map = loadTilemap(scene, FILE, { spawn: false });
    expect(map.objects).toHaveLength(7);
    expect(map.spawned.size).toBe(0);
    expect(scene.objects).toHaveLength(2);
  });

  it('warns about a type that looks like a typo', () => {
    const scene = world();
    scene.game.objectClass = () => {
      throw new Error('Unknown object "Dor". Did you mean "Door"? Objects live in …');
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const file = { ...FILE, layers: [FILE.layers[0]!, { type: 'objects', name: 'o', objects: [{ id: 1, type: 'Dor', x: 0, y: 0 }] }] }; // prettier-ignore
    expect(loadTilemap(scene, file).spawned.size).toBe(0);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/"Dor".*Did you mean "Door"/));
    warn.mockRestore();
  });

  it('brings back the tiles placed as objects after a rollback', () => {
    const scene = world();
    const map = loadTilemap(scene, FILE);
    const before = scene.snapshot();
    const tree = map.spawned.get(4)!;
    tree.destroy();
    scene.restore(before);
    expect(scene.byId(tree.id)).toMatchObject({ tile: 2, size: { width: 16, height: 32 } });
  });

  it('explains wrong files', () => {
    const scene = world();
    const load = (change: object) => () =>
      loadTilemap(scene, { ...FILE, ...change } as TilemapFile);
    expect(load({ layers: undefined })).toThrow(/spawn\(TilemapLayer/);
    expect(load({ layers: [] })).toThrow(/no tile layer/);
    expect(load({ tilesets: [] })).toThrow(/no tileset/);
    expect(load({ layers: [{ type: 'tile', name: 'a' }] })).toThrow(/use "tiles" or "objects"/);
    expect(load({ projection: 'hexagonal' })).toThrow(/hexagonal/);
  });

  it('shows one layer alone', () => {
    const scene = world();
    const layer = scene.spawn(TilemapLayer, { map: tilemapLayers(FILE).get('ground') });
    expect(layer.getTile(1, 1)).toBe(2);
  });

  it('has a schema that names every field of the format', () => {
    const schema = schemaFile as unknown as { $defs: Record<string, { properties?: object }> };
    const keys = (name: string) => Object.keys(schema.$defs[name]!.properties!);
    expect(keys('map')).toEqual(expect.arrayContaining(Object.keys(FILE)));
    for (const object of FILE.layers[2]!.objects!)
      expect(keys('object')).toEqual(expect.arrayContaining(Object.keys(object)));
  });
});

const TILED: TiledMapFile = {
  width: 4,
  height: 3,
  tilewidth: 64,
  tileheight: 32,
  orientation: 'isometric',
  infinite: false,
  tilesets: [
    {
      firstgid: 1,
      name: 'ground',
      image: '../art/Ground Tiles.png',
      tilewidth: 64,
      tileheight: 32,
      tiles: [
        { id: 1, properties: [{ name: 'solid', type: 'bool', value: true }] },
        {
          id: 2,
          animation: [
            { tileid: 2, duration: 100 },
            { tileid: 3, duration: 300 },
          ],
        },
        {
          id: 4,
          objectgroup: {
            objects: [
              { id: 1, x: 0, y: 16, polygon: [{ x: 0, y: 0 }, { x: 32, y: -16 }, { x: 64, y: 0 }] }, // prettier-ignore
            ],
          },
        },
      ],
    },
    { firstgid: 11, source: 'props.tsj' },
  ],
  layers: [
    {
      name: 'ground',
      type: 'tilelayer',
      data: [1, 2, 3, 0, 0x80000001, 0x60000001, 0, 0, 0, 0, 0, 11],
    },
    {
      name: 'deco',
      type: 'group',
      opacity: 0.5,
      offsety: -8,
      layers: [
        {
          name: 'walls',
          type: 'tilelayer',
          opacity: 0.5,
          offsety: -8,
          data: Array<number>(12).fill(0),
          properties: [
            { name: 'layer', type: 'string', value: 'actors' },
            { name: 'sort', type: 'bool', value: true },
          ],
        },
        { name: 'sky', type: 'imagelayer' },
      ],
    },
    {
      name: 'objects',
      type: 'objectgroup',
      objects: [
        { id: 1, name: 'start', type: 'Start', x: 48, y: 16, point: true },
        { id: 2, class: 'Area', x: 32, y: 0, width: 64, height: 32 },
        {
          id: 3,
          x: 64,
          y: 64,
          width: 64,
          height: 96,
          gid: 12,
          properties: [{ name: 'locked', type: 'bool', value: true }],
        },
      ],
    },
  ],
};
const PROPS = {
  name: 'props',
  image: 'props.png',
  tilewidth: 64,
  tileheight: 96,
  tileoffset: { x: 0, y: 4 },
  tiles: [
    {
      id: 1,
      type: 'Chest',
      properties: [
        { name: 'gold', type: 'int', value: 5 },
        { name: 'height', type: 'int', value: 24 },
      ],
    },
  ],
};

describe('importTiled', () => {
  const file = importTiled(TILED, {
    tilesets: { 'props.tsj': PROPS },
    images: { ground: 'ground-tiles' },
  });

  it('converts tilesets and tiles', () => {
    expect(file).toMatchObject({ projection: 'isometric', columns: 4, rows: 3, cellWidth: 64 });
    expect(file.tilesets[0]).toMatchObject({
      image: 'ground-tiles',
      firstTile: 1,
      solid: [2, 5],
      animated: { 3: { frames: [3, 4], fps: 5 } },
      shapes: { 5: [[0, 16], [32, 0], [64, 16]] }, // prettier-ignore
    });
    expect(file.tilesets[1]).toMatchObject({
      image: 'props',
      firstTile: 11,
      tileHeight: 96,
      offsetY: 4,
      heights: { 2: 24 },
    });
    const [plain, , , , mirrored, turned] = file.layers[0]!.tiles!;
    expect(plain).toBe(1);
    expect(mirrored).toBe(writeTile(1, { x: true }));
    expect(readTile(turned!)).toEqual({ tile: 1, flip: { x: false, y: true, diagonal: true } });
  });

  it('flattens groups and reads layer properties', () => {
    expect(file.layers.map((l) => [l.type, l.name])).toEqual([
      ['tiles', 'ground'],
      ['tiles', 'walls'],
      ['objects', 'objects'],
    ]);
    expect(file.layers[1]).toMatchObject({
      layer: 'actors',
      sort: true,
      opacity: 0.25,
      offsetY: -16,
    });
  });

  it('places isometric objects on the cells they were drawn on', () => {
    class Iso extends Scene {
      static override layers = ['ground', 'actors'];
      static override layerSort = { actors: 'iso' as const };
    }
    const scene = mapScene(Iso as new () => Scene<never>);
    const map = loadTilemap(scene, file, { spawn: false });
    // Tiled: column 1.5, row 0.5.
    expect(map.find('start')).toMatchObject({ x: 128, y: 32, cell: { column: 1, row: 0 } });
    const area = map.find('Area')!;
    expect(area.shape).toBe('polygon');
    expect(area.points).toEqual([
      { x: 128, y: 16 },
      { x: 192, y: 48 },
      { x: 160, y: 64 },
      { x: 96, y: 32 },
    ]);
    // A tile object stands on the point it was placed by, with the type and properties of its tile.
    const chest = map.find('Chest')!;
    expect(chest).toMatchObject({
      shape: 'tile',
      x: 96,
      y: 64 - 48,
      properties: { gold: 5, locked: true },
    });
  });

  it('keeps rectangles of other maps, turned around their center', () => {
    const { layers } = importTiled({
      ...TILED,
      orientation: 'orthogonal',
      tilesets: [TILED.tilesets[0]!],
      layers: [
        {
          name: 'o',
          type: 'objectgroup',
          offsetx: 10,
          objects: [{ id: 1, x: 0, y: 0, width: 40, height: 20, rotation: 90 }],
        },
      ],
    });
    const [object] = layers[0]!.objects!;
    // Turned 90° around its top left corner: its center is at (-10, 20), then the layer's offset.
    expect(object).toMatchObject({ shape: 'rectangle', angle: 90, width: 40, height: 20 });
    expect(object!.x).toBeCloseTo(-10 - 20 + 10);
    expect(object!.y).toBeCloseTo(20 - 10);
  });

  it('says what to change in Tiled', () => {
    const change = (map: object) => () =>
      importTiled({ ...TILED, tilesets: [TILED.tilesets[0]!], ...map } as TiledMapFile);
    expect(change({ infinite: true })).toThrow(/Infinite/);
    expect(change({ orientation: 'hexagonal' })).toThrow(/hexagonal/);
    expect(change({ tilesets: TILED.tilesets })).toThrow(/Embed Tileset.*'props\.tsj'/);
    expect(change({ tilesets: [{ name: 'many', tiles: [] }] })).toThrow(/collection of images/);
    const data = { name: 'g', type: 'tilelayer', data: 'eJw', encoding: 'base64' };
    expect(change({ layers: [data] })).toThrow(/as base64.*"CSV"/);
    const object = { id: 9, x: 0, y: 0, template: 'door.tx' };
    expect(change({ layers: [{ name: 'o', type: 'objectgroup', objects: [object] }] })).toThrow(
      /Detach/,
    );
  });
});

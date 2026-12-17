// Levels saved by LDtk (importLdtk), shown with loadTilemap.
import { describe, expect, it } from 'vitest';
import { importLdtk, ldtkLevels, type LdtkLayer, type LdtkProject } from '../src/objects/ldtk';
import { loadTilemap } from '../src/objects/map-file';
import { readTile } from '../src/objects/tilemap';
import { mapScene } from './map-helpers';

const layer = (name: string, type: string, rest: Partial<LdtkLayer>): LdtkLayer => ({
  __identifier: name,
  __type: type,
  __cWid: 4,
  __cHei: 2,
  __gridSize: 16,
  __opacity: 1,
  layerDefUid: 1,
  __tilesetDefUid: 10,
  visible: true,
  ...rest,
});

const project = (): LdtkProject => ({
  jsonVersion: '1.5.3',
  defs: {
    tilesets: [
      { uid: 9, identifier: 'Icons', relPath: null, tileGridSize: 16, __cWid: 2, __cHei: 2 },
      {
        uid: 10,
        identifier: 'Cave',
        relPath: '../art/cave-tiles.png',
        tileGridSize: 16,
        __cWid: 4,
        __cHei: 3,
        spacing: 1,
        padding: 2,
        enumTags: [
          { enumValueId: 'Solid', tileIds: [3, 1] },
          { enumValueId: 'Jump_thru', tileIds: [5] },
        ],
        customData: [
          { tileId: 2, data: '{"sound":"stone"}' },
          { tileId: 4, data: 'the nice one' },
        ],
      },
    ],
    layers: [
      {
        uid: 1,
        intGridValues: [
          { value: 1, identifier: 'walls' },
          { value: 3, identifier: 'water' },
          { value: 4, identifier: 'ladder_top' },
        ],
      },
    ],
  },
  levels: [
    {
      iid: 'level-a',
      identifier: 'Entrance',
      worldX: 0,
      worldY: -32,
      pxWid: 64,
      pxHei: 32,
      __bgColor: '#101020',
      fieldInstances: [{ __identifier: 'music', __type: 'String', __value: 'cave' }],
      layerInstances: [
        layer('Things', 'Entities', {
          __tilesetDefUid: null,
          __pxTotalOffsetX: 2,
          entityInstances: [
            {
              iid: 'hero',
              __identifier: 'Hero',
              __pivot: [0.5, 1],
              px: [24, 32],
              width: 16,
              height: 24,
            },
            {
              iid: 'door',
              __identifier: 'Door',
              __pivot: [0, 0],
              px: [48, 0],
              width: 16,
              height: 32,
              fieldInstances: [
                { __identifier: 'name', __type: 'String', __value: 'east' },
                {
                  __identifier: 'to',
                  __type: 'EntityRef',
                  __value: { entityIid: 'door-b', levelIid: 'level-b' },
                },
                {
                  __identifier: 'route',
                  __type: 'Array<Point>',
                  __value: [{ cx: 1, cy: 0 }],
                },
                { __identifier: 'key', __type: 'String', __value: null },
              ],
            },
          ],
        }),
        layer('Ground', 'IntGrid', {
          intGridCsv: [1, 0, 3, 4, 1, 1, 0, 9],
          autoLayerTiles: [
            { px: [0, 0], t: 1 },
            { px: [16, 0], t: 2, f: 1 },
            { px: [0, 0], t: 3, f: 3 },
            { px: [24, 16], t: 4 },
            { px: [32, 16], t: 4, a: 0.5 },
          ],
        }),
      ],
    },
    {
      iid: 'level-b',
      identifier: 'Lake',
      worldX: 64,
      worldY: 0,
      worldDepth: 1,
      pxWid: 64,
      pxHei: 32,
      layerInstances: [
        layer('Things', 'Entities', {
          entityInstances: [
            { iid: 'sign', __identifier: 'Sign', px: [0, 0], width: 16, height: 16 },
            { iid: 'door-b', __identifier: 'Door', px: [0, 0], width: 16, height: 16 },
          ],
        }),
      ],
    },
  ],
});

describe('importLdtk', () => {
  it('converts tilesets with their tags and data', () => {
    const { tilesets } = importLdtk(project());
    expect(tilesets[0]).toEqual({
      name: 'Cave',
      image: 'cave-tiles',
      tileWidth: 16,
      tileHeight: 16,
      firstTile: 1,
      margin: 2,
      spacing: 1,
      solid: [2, 4],
      jumpThru: [6],
      properties: { 3: { sound: 'stone' } },
    });
    expect(importLdtk(project(), { images: { Cave: '@assets/x.png' } }).tilesets[0]!.image).toBe(
      '@assets/x.png',
    );
  });

  it('puts stacked, shifted and faded tiles on layers of their own, in order', () => {
    const { layers } = importLdtk(project());
    expect(layers.map((l) => [l.name, l.type])).toEqual([
      ['Ground-grid', 'tiles'],
      ['Ground', 'tiles'],
      ['Ground-2', 'tiles'],
      ['Ground-3', 'tiles'],
      ['Ground-4', 'tiles'],
      ['Things', 'objects'],
    ]);
    const [, ground, stacked, shifted, faded] = layers;
    expect(ground!.tiles!.map((v) => readTile(v).tile)).toEqual([2, 3, 0, 0, 0, 0, 0, 0]);
    expect(readTile(ground!.tiles![1]!).flip).toMatchObject({ x: true, y: false });
    expect(readTile(stacked!.tiles![0]!)).toMatchObject({ tile: 4, flip: { x: true, y: true } });
    // Half a cell to the right: in its cell, drawn 8 px further.
    expect(shifted).toMatchObject({ offsetX: 8, tiles: [0, 0, 0, 0, 0, 5, 0, 0] });
    expect(faded).toMatchObject({ opacity: 0.5, tiles: [0, 0, 0, 0, 0, 0, 5, 0] });
  });

  it('turns entities and fields into objects', () => {
    const file = importLdtk(project());
    expect(file.properties).toEqual({ background: '#101020', music: 'cave' });
    expect(file.layers.at(-1)!.objects).toEqual([
      { id: 1, type: 'Hero', shape: 'rectangle', x: 18, y: 8, width: 16, height: 24 },
      {
        id: 2,
        name: 'east',
        type: 'Door',
        shape: 'rectangle',
        x: 50,
        y: 0,
        width: 16,
        height: 32,
        properties: { name: 'east', to: { level: 'Lake', id: 2 }, route: [{ x: 24, y: 8 }] },
      },
    ]);
  });

  it('gives collisions and values from the IntGrid layer, as the ground of the map', () => {
    const map = loadTilemap(
      mapScene(),
      importLdtk(project(), { solid: ['Walls'], jumpThru: ['ladder top'] }),
    );
    const { ground } = map;
    expect(ground.visible).toBe(false);
    expect([0, 1, 2, 3].map((c) => ground.isSolid(c, 0))).toEqual([true, false, false, false]);
    expect(ground.getTileProperties(2, 0)).toEqual({ value: 3, name: 'water' });
    // 9 has no definition any more: an empty cell.
    expect(ground.getTile(3, 1)).toBe(0);
    const shapes = ground.solidShapes({ x: 0, y: 0, width: 64, height: 32 });
    expect(shapes.filter((s) => s.jumpThru)).toHaveLength(1);
    expect(shapes).toHaveLength(4);
    expect(map.find('east')).toMatchObject({ x: 58, y: 16, width: 16 });
    // Nothing blocks by a guess.
    expect(importLdtk(project()).tilesets.at(-1)).toMatchObject({ solid: [], jumpThru: [] });
  });

  it('cuts layers with larger cells to the smallest size', () => {
    const p = project();
    p.levels[0]!.layerInstances!.push(
      layer('Back', 'Tiles', {
        __gridSize: 8,
        __cWid: 8,
        __cHei: 4,
        gridTiles: [{ px: [8, 8], t: 0 }],
      }),
    );
    const file = importLdtk(p, { solid: ['walls'] });
    expect(file).toMatchObject({ columns: 8, rows: 4, cellWidth: 8 });
    const at = (name: string) => file.layers.find((l) => l.name === name)!.tiles!;
    expect(at('Ground-grid').slice(0, 4).map(Boolean)).toEqual([true, true, false, false]);
    // A 16 px image stands on the bottom of its 8 px cell: from 8 to 24, cell row 2.
    expect(at('Back').indexOf(1)).toBe(2 * 8 + 1);
    expect(at('Ground').findIndex((v) => readTile(v).tile === 2)).toBe(8);
  });

  it('lists levels, of every world, and reads the one asked for', () => {
    const p = project();
    p.worlds = [{ identifier: 'Other', levels: [{ ...p.levels[1]!, identifier: 'Moon' }] }];
    expect(ldtkLevels(p)).toMatchObject([
      { name: 'Entrance', x: 0, y: -32, depth: 0, width: 64, properties: { music: 'cave' } },
      { name: 'Lake', x: 64, y: 0, depth: 1, properties: {} },
      { name: 'Moon' },
    ]);
    expect(importLdtk(p, { level: 'Moon' }).layers[0]!.objects).toHaveLength(2);
    expect(() => importLdtk(p, { level: 'Sun' })).toThrow(/Its levels: Entrance, Lake, Moon/);
  });

  it('says what to do with levels in their own files and images it cannot have', () => {
    const p = project();
    const [entrance] = p.levels;
    p.levels[0] = { ...entrance!, layerInstances: null, externalRelPath: 'world/Entrance.ldtkl' };
    expect(() => importLdtk(p)).toThrow(/Turn off "Save levels separately"/);
    expect(importLdtk(p, { levels: { Entrance: entrance! } }).columns).toBe(4);
    const icons = project();
    for (const l of icons.levels[0]!.layerInstances!) if (l.__tilesetDefUid) l.__tilesetDefUid = 9;
    expect(() => importLdtk(icons)).toThrow(/"Icons" has no image of its own/);
  });
});

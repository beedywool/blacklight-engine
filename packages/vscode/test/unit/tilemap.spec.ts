import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import rpgTypes from '../../src/core/rpg-map-objects.json';
import { TileGrid } from '../../src/core/engine';
import {
  ENGINE_TYPES,
  gameTypes,
  mergeTypes,
  packageTypes,
  readObjectClass,
} from '../../src/core/map-objects';
import {
  areaBetween,
  changeCorners,
  dragHandle,
  hitsObject,
  snapPoint,
} from '../../src/core/map-geometry';
import {
  cleanMask,
  masksOf,
  missingMasks,
  paintTerrain,
  tilesInMaskOrder,
} from '../../src/core/terrain';
import {
  applyMapEdit,
  collisionOf,
  FLIP_DIAGONAL,
  FLIP_X,
  FLIP_Y,
  gridOf,
  layersOf,
  nextFirstTile,
  parseMap,
  sheetSize,
  tilesetAt,
  tilesetsOf,
  type MapEdit,
  type MapFile,
  type MapObject,
  type ObjectLayer,
  type Terrain,
  type TileLayer,
} from '../../src/core/tilemap';
import { checkMapEdits } from '../../src/core/tilemap-check';
import { changedRange, patchMapText, printMap } from '../../src/core/tilemap-text';
import {
  eraseCells,
  flatten,
  floodCells,
  lineCells,
  paintHeights,
  paintStamp,
  rectangleCells,
  squareCells,
  stampCells,
  stampFrom,
  turnStamp,
} from '../../src/core/tilemap-tools';

const grid = (columns: number, rows: number, projection?: 'isometric' | 'staggered') =>
  new TileGrid({ columns, rows, cellWidth: 64, cellHeight: 32, projection });

const at = (g: TileGrid, indexes: number[]) =>
  indexes.map((i) => [i % g.columns, Math.floor(i / g.columns)]);

const TWO_LAYERS = `{
  "columns": 4,
  "rows": 3,
  "cellWidth": 16,
  "cellHeight": 16,
  "author": { "name": "Ann", "note": "kept" },
  "tilesets": [
    { "image": "town", "tileWidth": 16, "tileHeight": 16, "solid": [2], "x-source": "town.aseprite" }
  ],
  "layers": [
    {
      "type": "tiles",
      "name": "ground",
      "tiles": [
        1, 1, 1, 1,
        1, 0, 0, 1,
        1, 1, 1, 1
      ]
    },
    {
      "type": "objects",
      "name": "things",
      "x-color": "red",
      "objects": [
        { "id": 3, "name": "start", "type": "spawn", "x": 8, "y": 8 },
        { "id": 7, "type": "Door", "x": 16, "y": 16, "shape": "rectangle", "width": 16, "height": 16, "x-note": 1 }
      ]
    }
  ]
}
`;

const ONE_LAYER = `{
  "tileset": { "image": "tiles", "tileWidth": 8, "tileHeight": 8 },
  "columns": 3, "rows": 2,
  "tiles": [1, 2, 3, 0, 0, 0],
  "solid": true
}
`;

/** Applies edits to a file the way the extension does. */
function edit(text: string, ...edits: MapEdit[]): { text: string; map: MapFile } {
  const before = parseMap(text);
  const map = checkMapEdits(edits).reduce(applyMapEdit, before);
  const out = patchMapText(text, before, map);
  expect(JSON.parse(out)).toEqual(JSON.parse(JSON.stringify(map)));
  return { text: out, map: parseMap(out) };
}

const changedLines = (a: string, b: string) => {
  const before = a.split('\n');
  return b.split('\n').filter((line) => !before.includes(line));
};

describe('map tools', () => {
  const g = grid(6, 5);

  it('draws lines, rectangles and outlines inside the map', () => {
    expect(at(g, lineCells(g, { column: 0, row: 0 }, { column: 3, row: 3 }))).toEqual([
      [0, 0],
      [1, 1],
      [2, 2],
      [3, 3],
    ]);
    // A line has no gap whatever its slope, and both its ends.
    const line = at(g, lineCells(g, { column: 5, row: 1 }, { column: 0, row: 3 }));
    expect(line).toHaveLength(6);
    expect(line[0]).toEqual([5, 1]);
    expect(line.at(-1)).toEqual([0, 3]);
    expect(lineCells(g, { column: -2, row: 0 }, { column: 1, row: 0 })).toEqual([0, 1]);
    expect(rectangleCells(g, { column: 2, row: 2 }, { column: 1, row: 1 })).toEqual([7, 8, 13, 14]);
    expect(rectangleCells(g, { column: 0, row: 0 }, { column: 2, row: 2 }, true)).toHaveLength(8);
    expect(rectangleCells(g, { column: -5, row: -5 }, { column: 50, row: 50 })).toHaveLength(30);
  });

  it('fills an area bounded by other tiles', () => {
    // prettier-ignore
    const tiles = [
      0, 0, 9, 0, 0, 0,
      0, 0, 9, 0, 0, 0,
      9, 9, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0,
    ];
    expect(floodCells(g, tiles, { column: 0, row: 0 }).sort((a, b) => a - b)).toEqual([0, 1, 6, 7]);
    expect(floodCells(g, tiles, { column: 2, row: 0 })).toEqual([2, 8]);
    expect(floodCells(g, tiles, { column: 9, row: 0 })).toEqual([]);
  });

  it('fills along the edges of the diamonds on a staggered map', () => {
    const s = grid(4, 4, 'staggered');
    const tiles = new Array<number>(16).fill(0);
    // The four neighbors of (1, 1) across its edges, which are in the rows above and below.
    for (const [dc, dr] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const { column, row } = s.step({ column: 1, row: 1 }, dc, dr);
      tiles[row * 4 + column] = 5;
    }
    expect(floodCells(s, tiles, { column: 1, row: 1 })).toEqual([5]);
  });

  it('paints stamps lined up with the start of the stroke, and picks them from the map', () => {
    const stamp = { columns: 2, rows: 2, tiles: [1, 2, 3, 0] };
    const tiles = new Array<number>(30).fill(0);
    const first = paintStamp(g, tiles, stampCells(g, stamp, { column: 1, row: 1 }), stamp, {
      column: 1,
      row: 1,
    });
    expect([...first]).toEqual([
      [7, 1],
      [8, 2],
      [13, 3],
    ]);
    for (const [i, v] of first) tiles[i] = v;
    // One cell to the right: what it writes over the first stamp is what is already there.
    const second = paintStamp(g, tiles, stampCells(g, stamp, { column: 2, row: 1 }), stamp, {
      column: 1,
      row: 1,
    });
    expect([...second]).toEqual([
      [9, 1],
      [15, 3],
    ]);
    expect(stampFrom(g, tiles, { column: 2, row: 2 }, { column: 1, row: 1 })).toEqual(stamp);
    expect([...eraseCells(tiles, [0, 7])]).toEqual([[7, 0]]);
    expect(flatten(first)).toEqual([7, 1, 8, 2, 13, 3]);
  });

  it('mirrors and turns stamps with the flips the engine reads', () => {
    const stamp = { columns: 2, rows: 1, tiles: [5, 0] };
    expect(turnStamp(stamp, 'x').tiles).toEqual([0, 5 + FLIP_X]);
    const turned = turnStamp(stamp, 'turn');
    // A quarter turn clockwise: over the diagonal, then left to right.
    expect(turned).toEqual({ columns: 1, rows: 2, tiles: [5 + FLIP_X + FLIP_DIAGONAL, 0] });
    let back = { columns: 2, rows: 2, tiles: [1, 2 + FLIP_Y, 3 + FLIP_X, 4] };
    const before = back;
    for (let i = 0; i < 4; i++) back = turnStamp(back, 'turn');
    expect(back).toEqual(before);
    // Two mirrors are half a turn.
    expect(turnStamp(turnStamp(before, 'x'), 'y')).toEqual(
      turnStamp(turnStamp(before, 'turn'), 'turn'),
    );
  });
});

describe('terrains', () => {
  const full = (mode: Terrain['mode'], first = 1): Terrain => ({
    name: 'grass',
    mode,
    tiles: tilesInMaskOrder(
      mode,
      masksOf(mode).map((_, i) => i + first),
    ),
  });
  const maskAt = (terrain: Terrain, value: number) =>
    terrain.tiles.find((t) => t.tile === value)?.mask;
  const apply = (tiles: number[], changes: Map<number, number>) => {
    const out = [...tiles];
    for (const [i, v] of changes) out[i] = v;
    return out;
  };

  it('has 47 blob masks and 16 of each Wang mode', () => {
    expect(masksOf('blob')).toHaveLength(47);
    expect(masksOf('edge')).toHaveLength(16);
    expect(masksOf('corner')).toHaveLength(16);
    expect(cleanMask(2, 'blob')).toBe(0);
    expect(cleanMask(7, 'blob')).toBe(7);
    expect(cleanMask(255, 'edge')).toBe(85);
    expect(missingMasks({ ...full('blob'), tiles: full('blob').tiles.slice(1) })).toEqual([0]);
  });

  it('blob: fits the painted cells and the ones around them, edges of the map included', () => {
    const g = grid(5, 5);
    const terrain = full('blob');
    let tiles = new Array<number>(25).fill(0);
    tiles = apply(tiles, paintTerrain(g, tiles, terrain, 1, [12]));
    expect(maskAt(terrain, tiles[12]!)).toBe(0);
    expect(tiles.filter((t) => t)).toHaveLength(1);
    tiles = apply(tiles, paintTerrain(g, tiles, terrain, 1, [6, 7, 8, 11, 13, 16, 17, 18]));
    expect(maskAt(terrain, tiles[12]!)).toBe(255);
    expect(maskAt(terrain, tiles[6]!)).toBe(4 | 8 | 16);
    expect(maskAt(terrain, tiles[7]!)).toBe(4 | 8 | 16 | 32 | 64);
    // A cell in the corner of the map goes on outside it.
    const corner = paintTerrain(g, new Array<number>(25).fill(0), terrain, 1, [0]);
    expect(maskAt(terrain, corner.get(0)!)).toBe(cleanMask(1 | 2 | 32 | 64 | 128, 'blob'));
    // Erasing the middle opens the ones around it.
    tiles = apply(tiles, paintTerrain(g, tiles, terrain, 1, [12], false));
    expect(tiles[12]).toBe(0);
    expect(maskAt(terrain, tiles[7]!)).toBe(4 | 64);
  });

  it('edge: paths join by their sides only, with the number of the tileset', () => {
    const g = grid(5, 5);
    const terrain = full('edge');
    const changes = paintTerrain(g, new Array<number>(25).fill(0), terrain, 101, [11, 12, 17, 23]);
    expect(maskAt(terrain, changes.get(12)! - 100)).toBe(64 | 16);
    expect(maskAt(terrain, changes.get(11)! - 100)).toBe(4);
    expect(maskAt(terrain, changes.get(23)! - 100)).toBe(16);
    expect(changes.size).toBe(4);
  });

  it('corner: sets the four points of a cell and makes the transition around it', () => {
    const g = grid(5, 5);
    // Without the empty tile: what is outside the terrain stays empty.
    const terrain = { ...full('corner'), tiles: full('corner').tiles.filter((t) => t.mask) };
    let tiles = new Array<number>(25).fill(0);
    tiles = apply(tiles, paintTerrain(g, tiles, terrain, 1, [12]));
    expect(maskAt(terrain, tiles[12]!)).toBe(170);
    expect(maskAt(terrain, tiles[6]!)).toBe(8);
    expect(maskAt(terrain, tiles[7]!)).toBe(8 | 32);
    expect(maskAt(terrain, tiles[18]!)).toBe(128);
    expect(tiles.filter((t) => t)).toHaveLength(9);
    tiles = apply(tiles, paintTerrain(g, tiles, terrain, 1, [12], false));
    expect(tiles.every((t) => t === 0)).toBe(true);
  });

  it('follows the axes of isometric and staggered maps', () => {
    const terrain = full('edge');
    const iso = paintTerrain(
      grid(4, 4, 'isometric'),
      new Array<number>(16).fill(0),
      terrain,
      1,
      [5, 6],
    );
    expect(maskAt(terrain, iso.get(5)!)).toBe(4);
    const s = grid(4, 4, 'staggered');
    const right = s.step({ column: 1, row: 1 }, 1, 0);
    const pair = paintTerrain(s, new Array<number>(16).fill(0), terrain, 1, [
      5,
      right.row * 4 + right.column,
    ]);
    expect(maskAt(terrain, pair.get(5)!)).toBe(4);
    expect(maskAt(terrain, pair.get(right.row * 4 + right.column)!)).toBe(64);
  });

  it('takes the closest tile when a mask is missing, keeps fitting variants, uses weights', () => {
    const g = grid(40, 40);
    const terrain: Terrain = {
      name: 'floor',
      mode: 'blob',
      tiles: [
        { tile: 1, mask: 255, weight: 9 },
        { tile: 2, mask: 255 },
      ],
    };
    const cells = rectangleCells(g, { column: 0, row: 0 }, { column: 39, row: 39 });
    const tiles = apply(
      new Array<number>(1600).fill(0),
      paintTerrain(g, new Array<number>(1600).fill(0), terrain, 1, cells),
    );
    const rare = tiles.filter((t) => t === 2).length;
    expect(rare).toBeGreaterThan(80);
    expect(rare).toBeLessThan(260);
    // The same stroke again changes nothing: every variant still fits.
    expect(paintTerrain(g, tiles, terrain, 1, cells).size).toBe(0);
    expect(paintTerrain(g, tiles, { ...terrain, tiles: [] }, 1, cells).size).toBe(0);
  });
});

describe('ground heights', () => {
  const g = grid(6, 5);

  it('covers a square around the cell, cut at the edges', () => {
    expect(squareCells(g, { column: 2, row: 2 }, 1)).toEqual([14]);
    expect(squareCells(g, { column: 1, row: 1 }, 3)).toEqual([0, 1, 2, 6, 7, 8, 12, 13, 14]);
    expect(squareCells(g, { column: 2, row: 2 }, 2)).toEqual([14, 15, 20, 21]);
    expect(squareCells(g, { column: 5, row: 4 }, 3)).toEqual([22, 23, 28, 29]);
  });

  it('raises, lowers to 0 and levels, listing only what changes', () => {
    const heights = [0, 8, 16];
    const paint = (mode: 'raise' | 'lower' | 'level', step: number, to = 0) => [
      ...paintHeights(heights, [0, 1, 2], { mode, step, to }),
    ];
    expect(paint('raise', 8)).toEqual([
      [0, 8],
      [1, 16],
      [2, 24],
    ]);
    expect(paint('lower', 10)).toEqual([
      [1, 0],
      [2, 6],
    ]);
    expect(paint('level', 0, 8)).toEqual([
      [0, 8],
      [2, 8],
    ]);
    expect([...paintHeights(undefined, [3], { mode: 'raise', step: 4, to: 0 })]).toEqual([[3, 4]]);
  });

  it('writes them by row, and not at all once the ground is flat', () => {
    const { text, map } = edit(TWO_LAYERS, { op: 'heights', cells: [1, 8] });
    const row = (first: string) =>
      `    ${[first, ...new Array<string>(map.columns - 2).fill('0')].join(', ')}`;
    expect(text).toContain(`"heights": [\n${row('0, 8')},`);
    expect(edit(text, { op: 'heights', cells: [1, 0] }).map.heights).toBeUndefined();
    expect(() => edit(TWO_LAYERS, { op: 'heights', cells: [999, 8] })).toThrow(/no cell 999/);
    expect(() => checkMapEdits([{ op: 'heights', cells: [1] }])).toThrow(/heights\.cells/);
    expect(() => checkMapEdits([{ op: 'heights', cells: [1, -8] }])).toThrow();
  });
});

describe('map edits and their text', () => {
  it('changes one number for one cell', () => {
    const { text } = edit(TWO_LAYERS, { op: 'cells', layer: 0, cells: [5, 12] });
    expect(changedLines(TWO_LAYERS, text)).toEqual(['        1, 12, 0, 1,']);
    expect(changedRange(TWO_LAYERS, text)).toMatchObject({ text: '12' });
  });

  it('keeps unknown fields, key order and formatting through every kind of edit', () => {
    const { text } = edit(
      TWO_LAYERS,
      { op: 'objects.update', layer: 1, objects: [{ id: 7, patch: { x: 20.004 } }] },
      { op: 'objects.add', layer: 1, objects: [{ id: 0, type: 'Coin', x: 1, y: 2 }] },
      { op: 'objects.remove', layer: 1, ids: [3] },
      { op: 'tiles.update', tileset: 0, tiles: [4], count: 9, patch: { collision: 'jumpThru' } },
      { op: 'layer.update', layer: 0, patch: { opacity: 0.5 } },
    );
    expect(text).toContain('"author": { "name": "Ann", "note": "kept" }');
    expect(text).toContain('"x-color": "red"');
    expect(text).toContain('"x-source": "town.aseprite"');
    expect(text).toContain('"x-note": 1');
    expect(text).toContain('"x": 20,');
    expect(text).toContain('{ "id": 8, "type": "Coin", "x": 1, "y": 2 }');
    expect(text).not.toContain('"start"');
    expect(text).toContain('        1, 0, 0, 1,\n');
    expect(text.indexOf('"tilesets"')).toBeLessThan(text.indexOf('"layers"'));
  });

  it('keeps an old file with one layer in its shape', () => {
    const { text, map } = edit(
      ONE_LAYER,
      { op: 'cells', layer: 0, cells: [4, 3] },
      { op: 'layer.update', layer: 0, patch: { solid: null } },
    );
    expect(map.layers).toBeUndefined();
    expect(map.tiles).toEqual([1, 2, 3, 0, 3, 0]);
    expect(map.solid).toBeUndefined();
    expect(text).toContain('"tileset": { "image": "tiles", "tileWidth": 8, "tileHeight": 8 }');
    expect(gridOf(map).cellWidth).toBe(8);
    expect(() =>
      edit(ONE_LAYER, {
        op: 'layer.add',
        at: 1,
        layer: { type: 'objects', name: 'a', objects: [] },
      }),
    ).toThrow(/convert it/);
    const converted = edit(ONE_LAYER, { op: 'convert' }).map;
    expect(converted).toEqual({
      columns: 3,
      rows: 2,
      cellWidth: 8,
      cellHeight: 8,
      tilesets: [{ image: 'tiles', tileWidth: 8, tileHeight: 8 }],
      layers: [{ type: 'tiles', name: 'ground', tiles: [1, 2, 3, 0, 0, 0], solid: true }],
    });
  });

  it('adds, orders, renames and removes layers without touching the others', () => {
    const added = edit(TWO_LAYERS, {
      op: 'layer.add',
      at: 1,
      layer: { type: 'tiles', name: 'roofs', tiles: new Array<number>(12).fill(0) },
    });
    expect(added.text).toContain('"name": "roofs",\n      "tiles": [\n        0, 0, 0, 0,\n');
    expect(changedLines(TWO_LAYERS, added.text).length).toBeLessThan(7);
    const moved = edit(added.text, { op: 'layer.move', layer: 1, to: 0 });
    expect(moved.map.layers!.map((l) => l.name)).toEqual(['roofs', 'ground', 'things']);
    expect(moved.text).toContain('{ "id": 3, "name": "start", "type": "spawn", "x": 8, "y": 8 }');
    expect(() =>
      edit(added.text, { op: 'layer.update', layer: 1, patch: { name: 'ground' } }),
    ).toThrow(/already has/);
    expect(edit(moved.text, { op: 'layer.remove', layer: 0 }).map).toEqual(parseMap(TWO_LAYERS));
    expect(() => edit(TWO_LAYERS, { op: 'layer.remove', layer: 0 })).toThrow(/needs a tile layer/);
  });

  it('resizes from any side; objects follow their cell', () => {
    const { map, text } = edit(TWO_LAYERS, { op: 'resize', columns: 5, rows: 2, left: 1, top: -1 });
    expect((map.layers![0] as TileLayer).tiles).toEqual([0, 1, 0, 0, 1, 0, 1, 1, 1, 1]);
    expect((map.layers![1] as ObjectLayer).objects[1]).toMatchObject({ x: 32, y: 0 });
    expect(text).toContain('        0, 1, 0, 0, 1,\n        0, 1, 1, 1, 1\n');
    // On an isometric map more rows push everything to the right.
    const iso = edit(
      TWO_LAYERS,
      { op: 'map', patch: { projection: 'isometric', cellWidth: 32 } },
      { op: 'resize', columns: 4, rows: 5, left: 0, top: 0 },
    ).map;
    expect((iso.layers![1] as ObjectLayer).objects[0]).toMatchObject({ x: 40, y: 8 });
  });

  it('writes collisions, shapes and animations per tile', () => {
    const set = (tiles: number[], patch: object, from = TWO_LAYERS) =>
      edit(from, { op: 'tiles.update', tileset: 0, tiles, patch, count: 4 } as MapEdit);
    const slope: [number, number][] = [
      [0, 16],
      [16, 0],
      [16, 16],
    ];
    const { map } = set([5], { collision: 'solid', shape: slope });
    expect(map.tilesets![0]).toMatchObject({ solid: [2, 5], shapes: { 5: slope } });
    const none = set([2, 5], { collision: 'none' }, set([5], { shape: slope }).text).map
      .tilesets![0]!;
    expect(none.shapes).toBeUndefined();
    expect(none.solid).toBeUndefined();
    const animated = set([7], { animation: { frames: [7, 8], fps: 4 } });
    expect(animated.text).toContain('"animated": { "7": { "frames": [7, 8], "fps": 4 } }');
    expect(set([7], { animation: null }, animated.text).map).toEqual(parseMap(TWO_LAYERS));
    // Every tile of a solid layer blocks: freeing one writes the others out.
    const single = edit(ONE_LAYER, {
      op: 'tiles.update',
      tileset: 0,
      tiles: [2],
      count: 4,
      patch: { collision: 'none' },
    }).map.tileset!;
    expect(single.solid).toEqual([1, 3, 4]);
    expect(collisionOf(single, 2, true)).toBe('none');
    expect(() =>
      set([1], {
        shape: [
          [0, 0],
          [16, 0],
          [8, 4],
          [16, 16],
          [0, 16],
        ],
      }),
    ).toThrow(/convex/);
  });

  it('numbers tiles across tilesets and refuses to remove one in use', () => {
    const tileset = { image: 'props', tileWidth: 16, tileHeight: 32, firstTile: 101 };
    const { map, text } = edit(TWO_LAYERS, { op: 'tileset.add', tileset });
    expect(tilesetAt(map.tilesets!, 100)).toEqual({ index: 0, local: 100 });
    expect(tilesetAt(map.tilesets!, 103)).toEqual({ index: 1, local: 3 });
    expect(nextFirstTile(map.tilesets!, [60, 20])).toBe(121);
    const used = edit(text, { op: 'cells', layer: 0, cells: [0, 101 + FLIP_X] }).text;
    expect(() => edit(used, { op: 'tileset.remove', tileset: 1 })).toThrow(/erase them/);
    expect(edit(text, { op: 'tileset.remove', tileset: 1 }).map).toEqual(parseMap(TWO_LAYERS));
    // The single-layer shape keeps its first tileset apart.
    const single = edit(ONE_LAYER, { op: 'tileset.add', tileset }).map;
    expect(tilesetsOf(single)).toHaveLength(2);
    expect(single.tilesets).toHaveLength(1);
    expect(
      sheetSize(
        { image: '', tileWidth: 16, tileHeight: 16, margin: 1, spacing: 2 },
        { width: 72, height: 35 },
      ),
    ).toEqual({ columns: 4, rows: 2, count: 8 });
  });

  it('keeps Windows line breaks and tab indentation', () => {
    const text = TWO_LAYERS.replace(/^( {2})+/gm, (s) => '\t'.repeat(s.length / 2)).replaceAll(
      '\n',
      '\r\n',
    );
    const out = edit(
      text,
      { op: 'cells', layer: 0, cells: [0, 4] },
      { op: 'map', patch: { properties: { music: 'town' } } },
    ).text;
    expect(out).toContain('\r\n\t"properties": { "music": "town" }\r\n}');
    expect(out.replaceAll('\r\n', '')).not.toContain('\n');
  });

  it('round-trips the maps of the repository without a change', () => {
    const repo = join(import.meta.dirname, '../../../..');
    for (const path of [
      'e2e/fixtures/runtime/scenes/iso/town.tilemap.json',
      'docs/examples/concepts/map-objects/room.tilemap.json',
      'docs/examples/concepts/isometric/town.tilemap.json',
    ]) {
      const text = readFileSync(join(repo, path), 'utf8');
      const map = parseMap(text);
      expect(patchMapText(text, map, { ...map })).toBe(text);
      const index = layersOf(map).findIndex((l) => l.type === 'tiles');
      const old = (layersOf(map)[index] as TileLayer).tiles[3]!;
      const there = edit(text, { op: 'cells', layer: index, cells: [3, 99] }).text;
      expect(there).not.toBe(text);
      expect(edit(there, { op: 'cells', layer: index, cells: [3, old] }).text).toBe(text);
      expect(parseMap(printMap(map))).toEqual(map);
    }
  });

  it('says what is wrong with a file', () => {
    expect(() => parseMap('{"columns": 2, "rows": 0}')).toThrow(/"rows"/);
    expect(() => parseMap('{"columns": 2, "rows": 2}')).toThrow(/not a tile map/);
    expect(() => parseMap(TWO_LAYERS.replace('1, 0, 0, 1,', '1, 0, 0,'))).toThrow(
      /"ground" has 11 tiles; 4 × 3 cells need 12/,
    );
    expect(() => parseMap(TWO_LAYERS.replace('"columns": 4', '"columns": 4000000'))).toThrow(
      /more than/,
    );
  });

  it('refuses what a page should not send', () => {
    const bad = (edit: unknown, message: RegExp) =>
      expect(() => checkMapEdits([edit])).toThrow(message);
    bad({ op: 'nope' }, /a known edit/);
    bad({ op: '__proto__' }, /a known edit/);
    bad({ op: 'cells', layer: 0, cells: [0] }, /index and a value/);
    bad({ op: 'cells', layer: 0, cells: [0, -1] }, /tile values/);
    bad({ op: 'cells', layer: 0, cells: [0, 1], path: '/etc' }, /does not know/);
    bad({ op: 'layer.update', layer: 0, patch: { tiles: [] } }, /does not know/);
    bad({ op: 'resize', columns: 1e9, rows: 1, left: 0, top: 0 }, /columns/);
    bad({ op: 'objects.update', layer: 0, objects: [{ id: 1, patch: { x: null } }] }, /x/);
    expect(() => checkMapEdits('x')).toThrow(/a list of edits/);
    expect(() =>
      applyMapEdit(parseMap(TWO_LAYERS), { op: 'cells', layer: 0, cells: [99, 1] }),
    ).toThrow(/no cell 99/);
  });
});

describe('object types', () => {
  it('reads the fields of the game objects, with those of their parents', () => {
    const types = gameTypes(ts, [
      {
        name: 'Door',
        source: `import { TriggerZone } from '@blacklight/core';
/** Goes to another map. */
export default class Door extends TriggerZone {
  static override tags = ['door'];
  /** Map behind it. */
  to = 'inn';
  locked = false;
  side: 'left' | 'right' = 'left';
  price?: number;
  private timer = 0;
  target!: Hero;
  onEnter() {}
}`,
      },
      { name: 'Gate', source: `export default class Gate extends Door { to = 'castle'; }` },
    ]);
    expect(types[0]).toMatchObject({
      name: 'Door',
      description: 'Goes to another map.',
      shapes: ENGINE_TYPES[0]!.shapes,
    });
    expect(types[0]!.properties).toEqual([
      { name: 'to', kind: 'string', default: 'inn', description: 'Map behind it.' },
      { name: 'locked', kind: 'boolean', default: false },
      { name: 'side', kind: 'choice', options: ['left', 'right'], default: 'left' },
      { name: 'price', kind: 'number' },
      expect.objectContaining({ name: 'detects' }),
    ]);
    expect(types[1]!.shapes[0]).toBe('rectangle');
    expect(types[1]!.properties.map((p) => p.name)).toEqual([
      'to',
      'locked',
      'side',
      'price',
      'detects',
    ]);
    expect(readObjectClass(ts, 'export const x = 1;')).toBeUndefined();
  });

  it('checks the types of a package and lets the game win', () => {
    const rpg = packageTypes({
      Door: {
        shapes: ['rectangle', 'star'],
        properties: { to: { type: 'string', refers: 'scene' }, x: { type: 'function' } },
      },
      Broken: 5,
    });
    expect(rpg).toEqual([
      {
        name: 'Door',
        from: 'package',
        shapes: ['rectangle'],
        properties: [{ name: 'to', kind: 'string', refers: 'scene' }],
      },
    ]);
    expect(packageTypes('no')).toEqual([]);
    const copy = packageTypes(rpgTypes);
    expect(copy.map((t) => t.name)).toContain('Npc');
    expect(copy.find((t) => t.name === 'Event')?.properties).toContainEqual(
      expect.objectContaining({ name: 'trigger', kind: 'choice', default: 'interact' }),
    );
    const game = gameTypes(ts, [{ name: 'Door', source: 'export default class Door {}' }]);
    expect(mergeTypes(game, rpg, ENGINE_TYPES).filter((t) => t.name === 'Door')).toEqual(game);
  });

  // The extension cannot import the package (it draws), so it ships a copy of the list.
  const source = join(import.meta.dirname, '../../../rpg/src/events/map-objects.ts');
  it.skipIf(!existsSync(source))('has the types of @blacklight/rpg', async () => {
    const { RPG_MAP_OBJECTS } = (await import(/* @vite-ignore */ source)) as {
      RPG_MAP_OBJECTS: unknown;
    };
    expect(rpgTypes).toEqual(JSON.parse(JSON.stringify(RPG_MAP_OBJECTS)));
  });
});

describe('map objects', () => {
  const g = grid(6, 5);
  const iso = grid(6, 5, 'isometric');

  it('snaps to cells in every projection', () => {
    expect(snapPoint(g, { x: 70, y: 40 }, 'cell', 'center')).toEqual({ x: 96, y: 48 });
    expect(snapPoint(g, { x: 70, y: 40 }, 'cell', 'corner')).toEqual({ x: 64, y: 32 });
    expect(snapPoint(g, { x: 70.4, y: 40 }, 'off', 'corner')).toEqual({ x: 70, y: 40 });
    const center = iso.center(2, 1);
    expect(snapPoint(iso, { x: center.x + 3, y: center.y - 2 }, 'cell', 'center')).toEqual(center);
    expect(snapPoint(iso, { x: center.x + 25, y: center.y }, 'cell', 'corner')).toEqual({
      x: center.x + 32,
      y: center.y,
    });
  });

  it('draws areas as rectangles, and as polygons of cells on isometric maps', () => {
    expect(areaBetween(g, { x: 130, y: 70 }, { x: 60, y: 30 }, 'cell')).toEqual({
      shape: 'rectangle',
      x: 64,
      y: 32,
      width: 64,
      height: 32,
    });
    expect(areaBetween(g, { x: 1, y: 1 }, { x: 2, y: 2 }, 'cell')).toBeUndefined();
    const rows = grid(6, 5, 'staggered');
    expect(areaBetween(rows, rows.center(1, 0), rows.center(2, 2), 'cell')).toEqual({
      shape: 'rectangle',
      x: rows.center(1, 0).x - rows.cellWidth / 2,
      y: 0,
      width: rows.cellWidth * 2,
      height: rows.cellHeight * 2,
    });
    const area = areaBetween(iso, iso.center(1, 1), iso.center(3, 2), 'cell')!;
    expect(area.shape).toBe('polygon');
    // Every cell between the two, and no other, has its center in it.
    const object = { id: 1, ...area } as MapObject;
    const covered = [];
    for (let row = 0; row < 5; row++)
      for (let column = 0; column < 6; column++)
        if (hitsObject(object, iso.center(column, row), 0)) covered.push([column, row]);
    expect(covered).toEqual([
      [1, 1],
      [2, 1],
      [3, 1],
      [1, 2],
      [2, 2],
      [3, 2],
    ]);
  });

  it('hits, resizes and edits corners', () => {
    const box: MapObject = { id: 1, shape: 'rectangle', x: 10, y: 10, width: 20, height: 10 };
    expect(hitsObject(box, { x: 20, y: 15 }, 0)).toBe(true);
    expect(hitsObject({ ...box, angle: 90 }, { x: 20, y: 24 }, 0)).toBe(true);
    expect(hitsObject(box, { x: 20, y: 24 }, 2)).toBe(false);
    expect(dragHandle(box, 0, { x: 40, y: 5 })).toEqual({ x: 30, y: 5, width: 10, height: 15 });
    const route: MapObject = {
      id: 2,
      shape: 'polyline',
      x: 5,
      y: 5,
      points: [
        [0, 0],
        [10, 0],
      ],
    };
    expect(hitsObject(route, { x: 10, y: 6 }, 2)).toBe(true);
    expect(dragHandle(route, 0, { x: 0, y: 0 })).toEqual({
      x: 0,
      y: 0,
      points: [
        [0, 0],
        [15, 5],
      ],
    });
    expect(changeCorners(route, { remove: 0 })).toBeUndefined();
    expect(changeCorners(route, { after: 0, at: { x: 8, y: 9 } })!.points).toEqual([
      [0, 0],
      [3, 4],
      [10, 0],
    ]);
  });
});

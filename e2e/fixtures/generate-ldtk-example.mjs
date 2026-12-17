// Writes docs/examples/concepts/ldtk/world.ldtk.json: two rooms as LDtk saves them, with an
// IntGrid, the tiles its rules placed and entities. Original content, made for the docs.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const GRID = 16;
const tiles = (rows) =>
  rows.flatMap((row, y) =>
    [...row].flatMap((c, x) => (c === '#' ? [{ px: [x * GRID, y * GRID], f: 0, t: 0, a: 1 }] : [])),
  );
const entity = (iid, name, x, y, width, height, fields = {}) => ({
  iid,
  __identifier: name,
  __pivot: [0.5, 0.5],
  px: [x * GRID + GRID / 2, y * GRID + GRID / 2],
  width,
  height,
  fieldInstances: Object.entries(fields).map(([key, [type, value]]) => ({
    __identifier: key,
    __type: type,
    __value: value,
  })),
});
const layer = (name, type, rows, rest) => ({
  __identifier: name,
  __type: type,
  __cWid: rows[0].length,
  __cHei: rows.length,
  __gridSize: GRID,
  __opacity: 1,
  __pxTotalOffsetX: 0,
  __pxTotalOffsetY: 0,
  __tilesetDefUid: type === 'Entities' ? null : 10,
  layerDefUid: type === 'Entities' ? 2 : 1,
  visible: true,
  intGridCsv: [],
  autoLayerTiles: [],
  gridTiles: [],
  entityInstances: [],
  ...rest,
});
const level = (identifier, worldX, rows, entities) => ({
  iid: identifier.toLowerCase(),
  identifier,
  worldX,
  worldY: 0,
  worldDepth: 0,
  pxWid: rows[0].length * GRID,
  pxHei: rows.length * GRID,
  __bgColor: '#141414',
  fieldInstances: [{ __identifier: 'title', __type: 'String', __value: identifier }],
  layerInstances: [
    layer('Entities', 'Entities', rows, { entityInstances: entities }),
    layer('Walls', 'IntGrid', rows, {
      intGridCsv: rows.flatMap((row) => [...row].map((c) => (c === '#' ? 1 : c === '~' ? 2 : 0))),
      autoLayerTiles: tiles(rows),
    }),
  ],
});

const project = {
  jsonVersion: '1.5.3',
  defs: {
    tilesets: [
      {
        uid: 10,
        identifier: 'Tiles',
        relPath: 'tiles.png',
        tileGridSize: GRID,
        __cWid: 4,
        __cHei: 1,
      },
    ],
    layers: [
      {
        uid: 1,
        intGridValues: [
          { value: 1, identifier: 'walls' },
          { value: 2, identifier: 'mud' },
        ],
      },
      { uid: 2, intGridValues: [] },
    ],
  },
  levels: [
    level(
      'Cellar',
      0,
      [
        '####################',
        '#.....#............#',
        '#.....#....~~~.....#',
        '#.....#....~~~.....#',
        '#..........~~~......',
        '#..........~~~......',
        '#.....#....~~~.....#',
        '#.....#....~~~.....#',
        '#.....#............#',
        '#.....#............#',
        '####################',
      ],
      [
        entity('a-hero', 'Hero', 2, 4, 10, 10),
        entity('a-door', 'Door', 19, 4.5, 16, 32, {
          to: ['EntityRef', { entityIid: 'b-door', levelIid: 'yard' }],
        }),
      ],
    ),
    level(
      'Yard',
      320,
      [
        '####################',
        '#..................#',
        '#..###......###....#',
        '#..#..........#....#',
        '...................#',
        '...................#',
        '#..#..........#....#',
        '#..###......###....#',
        '#.......~~.........#',
        '#.......~~.........#',
        '####################',
      ],
      [
        entity('b-door', 'Door', 0, 4.5, 16, 32, {
          to: ['EntityRef', { entityIid: 'a-door', levelIid: 'cellar' }],
        }),
      ],
    ),
  ],
};
writeFileSync(
  join(import.meta.dirname, '../../docs/examples/concepts/ldtk/world.ldtk.json'),
  JSON.stringify(project),
);

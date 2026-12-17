// Run with `node e2e/fixtures/generate-rpg-kit-assets.mjs`. Draws the art of the RPG kit fixture and
// of the docs examples (tiles, people, a portrait), and writes the two maps of the fixture.
// Everything is original and CC0.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../packages/cli/package.json', import.meta.url));
const { PNG } = require('pngjs');

const write = (files, content) => {
  for (const file of files) {
    const url = new URL(file, import.meta.url);
    mkdirSync(new URL('.', url), { recursive: true });
    writeFileSync(url, content);
  }
};

class Canvas {
  constructor(width, height) {
    this.png = new PNG({ width, height });
  }
  dot(x, y, color) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x < 0 || y < 0 || x >= this.png.width || y >= this.png.height) return;
    const i = (y * this.png.width + x) * 4;
    this.png.data.set([color >> 16, (color >> 8) & 255, color & 255, 255], i);
  }
  rect(x, y, width, height, color) {
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) this.dot(x + i, y + j, color);
  }
  ellipse(cx, cy, rx, ry, color) {
    for (let y = Math.floor(cy - ry); y <= cy + ry; y++)
      for (let x = Math.floor(cx - rx); x <= cx + rx; x++)
        if (((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 <= 1) this.dot(x, y, color);
  }
  save(...files) {
    write(files, PNG.sync.write(this.png));
  }
}

// Tiles, 32 px: one strip.
const S = 32;
const GRASS = 0x4f8a4b;
const TILES = [
  'grass',
  'path',
  'water',
  'wall',
  'tree',
  'floor',
  'chest',
  'open',
  'sign',
  'roof',
  'doorway',
  'flowers',
  'lamp',
];
const id = (name) => TILES.indexOf(name) + 1;
const tiles = new Canvas(S * TILES.length, S);
const speckle = (x, color, seed) => {
  for (let i = 0; i < 14; i++)
    tiles.rect(x + ((i * 37 + seed * 11) % 30), (i * 53 + seed * 7) % 30, 2, 1, color);
};
const draw = {
  grass: (x) => (tiles.rect(x, 0, S, S, GRASS), speckle(x, 0x5e9c57, 1)),
  path: (x) => (tiles.rect(x, 0, S, S, 0xc9ae7c), speckle(x, 0xb89a68, 2)),
  water: (x) => {
    tiles.rect(x, 0, S, S, 0x3b78a8);
    for (const [a, b] of [
      [4, 8],
      [18, 14],
      [8, 24],
    ])
      tiles.rect(x + a, b, 9, 2, 0x6ba5cf);
  },
  wall: (x) => {
    tiles.rect(x, 0, S, S, 0x8d8577);
    for (let row = 0; row < 4; row++) {
      tiles.rect(x, row * 8 + 7, S, 1, 0x6a6357);
      for (let i = 0; i < 3; i++) tiles.rect(x + i * 12 + (row % 2) * 6, row * 8, 1, 7, 0x6a6357);
    }
  },
  tree: (x) => {
    draw.grass(x);
    tiles.rect(x + 13, 22, 6, 9, 0x6b4a2f);
    tiles.ellipse(x + 16, 14, 14, 13, 0x2c5e38);
    tiles.ellipse(x + 13, 10, 8, 7, 0x3c7546);
  },
  floor: (x) => {
    tiles.rect(x, 0, S, S, 0x5b5563);
    tiles.rect(x, 0, S, 1, 0x4a4552);
    tiles.rect(x, 0, 1, S, 0x4a4552);
  },
  chest: (x) => {
    tiles.rect(x + 5, 10, 22, 18, 0x8a5a2c);
    tiles.rect(x + 5, 10, 22, 7, 0xa9713a);
    tiles.rect(x + 5, 16, 22, 2, 0x4e3218);
    tiles.rect(x + 14, 14, 4, 6, 0xf0cf6a);
  },
  open: (x) => {
    tiles.rect(x + 5, 6, 22, 7, 0x6f4722);
    tiles.rect(x + 5, 13, 22, 6, 0x22160b);
    tiles.rect(x + 5, 18, 22, 10, 0x8a5a2c);
  },
  sign: (x) => {
    tiles.rect(x + 14, 16, 4, 14, 0x6b4a2f);
    tiles.rect(x + 4, 6, 24, 13, 0xb98a52);
    for (const y of [9, 12, 15]) tiles.rect(x + 8, y, 16, 1, 0x5b3c20);
  },
  roof: (x) => {
    tiles.rect(x, 0, S, S, 0xa4483f);
    for (let row = 0; row < 4; row++) tiles.rect(x, row * 8 + 7, S, 1, 0x7c332d);
  },
  doorway: (x) => {
    draw.wall(x);
    tiles.rect(x + 7, 5, 18, 27, 0x4e3218);
    tiles.rect(x + 9, 7, 14, 25, 0x2a1b10);
  },
  flowers: (x) => {
    draw.grass(x);
    for (const [a, b, c] of [
      [7, 9, 0xf3d34a],
      [20, 7, 0xe88bb0],
      [13, 20, 0xf3f0e8],
      [25, 22, 0xf3d34a],
    ]) {
      tiles.ellipse(x + a, b, 3, 3, c);
      tiles.rect(x + a - 1, b - 1, 2, 2, 0x8a5a2c);
    }
  },
  lamp: (x) => {
    tiles.rect(x + 14, 10, 4, 20, 0x3a3a42);
    tiles.ellipse(x + 16, 8, 6, 6, 0xffd977);
    tiles.ellipse(x + 16, 8, 3, 3, 0xfff6d8);
  },
};
TILES.forEach((name, i) => draw[name](i * S));
tiles.save('./rpg-kit/assets/tiles.png', '../../docs/examples/assets/fen-tiles.png');

// People, 24 × 32: two steps down, two up, two sideways (looking right).
function person({ hair, skin = 0xe9b990, coat, legs, hat }, ...files) {
  const sheet = new Canvas(24 * 6, 32);
  for (let frame = 0; frame < 6; frame++) {
    const x = frame * 24;
    const view = ['down', 'up', 'side'][frame >> 1];
    const step = frame % 2;
    sheet.rect(x + 7, 24, 4, step ? 6 : 7, legs);
    sheet.rect(x + 13, 24, 4, step ? 7 : 6, legs);
    sheet.rect(x + 6, 15, 12, 11, coat);
    sheet.rect(x + 4, 16 + step, 2, 7, coat);
    sheet.rect(x + 18, 17 - step, 2, 7, coat);
    sheet.ellipse(x + 12, 9, 7, 7, view === 'up' ? hair : skin);
    sheet.rect(x + 5, 3, 14, view === 'up' ? 9 : 4, hair);
    if (view === 'down') {
      sheet.rect(x + 9, 9, 2, 3, 0x2a2130);
      sheet.rect(x + 14, 9, 2, 3, 0x2a2130);
    } else if (view === 'side') {
      sheet.rect(x + 5, 3, 5, 9, hair);
      sheet.rect(x + 15, 9, 2, 3, 0x2a2130);
    }
    if (hat) {
      sheet.rect(x + 3, 3, 18, 2, hat);
      sheet.rect(x + 7, 0, 10, 4, hat);
    }
  }
  sheet.save(...files);
}
const docs = '../../docs/examples/assets/';
person(
  { hair: 0x5a3a24, coat: 0x2f6fb0, legs: 0x3a3a4a },
  './rpg-kit/objects/hero/hero@24x32.png',
  `${docs}noor@24x32.png`,
);
person(
  { hair: 0xd9d4cc, coat: 0x8d4fa0, legs: 0x4c3a5c },
  './rpg-kit/objects/orla/orla@24x32.png',
  `${docs}orla@24x32.png`,
);
person(
  { hair: 0x2a2130, skin: 0xb97f56, coat: 0xb0552f, legs: 0x43332a, hat: 0xd9a441 },
  './rpg-kit/objects/brom/brom@24x32.png',
  `${docs}brom@24x32.png`,
);
person(
  { hair: 0xc8702f, coat: 0x4f9a6a, legs: 0x5a4a35 },
  './rpg-kit/objects/pip/pip@24x32.png',
  `${docs}pip@24x32.png`,
);
for (const name of ['hero', 'orla', 'brom', 'pip']) {
  const pair = (from) => ({ frames: [from, from + 1], fps: 6 });
  const anims = (source) =>
    JSON.stringify(
      {
        source,
        default: 'idle-down',
        // The feet are in the middle of the cell.
        pivot: { x: 12, y: 24 },
        hitbox: { type: 'box', x: -8, y: -8, width: 16, height: 16 },
        animations: {
          'idle-down': { frames: [0] },
          'idle-up': { frames: [2] },
          'idle-side': { frames: [4] },
          'walk-down': pair(0),
          'walk-up': pair(2),
          'walk-side': pair(4),
        },
      },
      null,
      2,
    ) + '\n';
  write([`./rpg-kit/objects/${name}/${name}.anim.json`], anims(`./${name}@24x32.png`));
  if (name === 'brom') continue;
  const who = name === 'hero' ? 'noor' : name;
  write(
    [`../../docs/examples/rpg/village/objects/${who}/${who}.anim.json`],
    anims(`@assets/${who}@24x32.png`),
  );
}

// Portrait of Orla.
const face = new Canvas(160, 200);
face.ellipse(80, 190, 74, 62, 0x8d4fa0);
face.rect(66, 118, 28, 30, 0xd6a37c);
face.ellipse(80, 78, 56, 62, 0xb8b2aa);
face.ellipse(80, 88, 40, 46, 0xe9b990);
face.ellipse(80, 48, 46, 22, 0xd9d4cc);
for (const x of [64, 96]) {
  face.ellipse(x, 88, 6, 7, 0xffffff);
  face.ellipse(x, 89, 3, 4, 0x2a2130);
  face.rect(x - 8, 75, 16, 3, 0x9c968e);
}
face.rect(70, 114, 20, 3, 0x9c5548);
face.save('./rpg-kit/assets/orla.png', `${docs}orla.png`);

// Maps: one character per cell, then what stands on them.
const LEGEND = {
  '.': 'grass',
  ',': 'path',
  '~': 'water',
  '#': 'wall',
  T: 'tree',
  _: 'floor',
  '^': 'roof',
  D: 'doorway',
  f: 'flowers',
};
const SOLID = ['water', 'wall', 'tree', 'roof'].map(id);
const point = (column, row) => ({ x: column * S + S / 2, y: row * S + S / 2 });
const tile = (name, column, row) => ({
  shape: 'tile',
  tile: id(name),
  x: column * S,
  y: row * S,
  width: S,
  height: S,
});
const cells = (column, row, columns = 1, rows = 1) => ({
  shape: 'rectangle',
  x: column * S,
  y: row * S,
  width: columns * S,
  height: rows * S,
});
function map(files, title, rows, objects, image = '@assets/tiles.png') {
  write(
    files,
    JSON.stringify(
      {
        projection: 'orthogonal',
        columns: rows[0].length,
        rows: rows.length,
        cellWidth: S,
        cellHeight: S,
        properties: { title },
        tilesets: [{ image, firstTile: 1, tileWidth: S, tileHeight: S, solid: SOLID }],
        layers: [
          {
            name: 'ground',
            type: 'tiles',
            tiles: rows.flatMap((r) => [...r].map((c) => (c === ' ' ? 0 : id(LEGEND[c])))),
          },
          {
            name: 'actors',
            type: 'objects',
            objects: objects.map((o, i) => ({ id: i + 1, ...o })),
          },
        ],
      },
      null,
      1,
    ) + '\n',
  );
}

map(
  ['./rpg-kit/scenes/village/village.tilemap.json'],
  'Low Fen',
  [
    'TTTTTTTTTTTTTTTTTT',
    'T..^^^....f..^^^.T',
    'T..^^^.......^^^.T',
    'T..#D#...f...#D#.T',
    'T...,.........,..T',
    'T...,,,,,,,,,,,..T',
    'T.f....,......f..T',
    'T~~~...,.........T',
    'T~~~~..,....f....T',
    'T~~~...,.........T',
    'T.f..............T',
    'TTTTTTTTTTTTTTTTTT',
  ],
  [
    { type: 'Spawn', name: 'start', ...point(7, 8), properties: { facing: 'up' } },
    { type: 'Spawn', name: 'cellar-door', ...point(4, 4), properties: { facing: 'down' } },
    {
      type: 'Door',
      name: 'cellar',
      ...cells(4, 3),
      properties: { to: 'cellar', spawn: 'stairs' },
    },
    {
      type: 'Door',
      name: 'mill',
      ...cells(14, 3),
      properties: { key: 'mill-key', text: 'The mill is shut for the season.' },
    },
    {
      type: 'Sign',
      name: 'sign',
      ...tile('sign', 9, 4),
      properties: { text: 'Low Fen. Mind the water after dark.' },
    },
    {
      type: 'Chest',
      name: 'chest',
      ...tile('chest', 15, 7),
      properties: { item: 'tonic', count: 2, openTile: id('open') },
    },
    {
      type: 'Npc',
      name: 'orla',
      ...point(7, 4),
      properties: { object: 'Orla', script: 'orla', speaker: 'orla', portrait: 'orla' },
    },
    {
      type: 'Npc',
      name: 'brom',
      ...point(12, 6),
      properties: {
        object: 'Brom',
        speaker: 'Brom',
        text: 'Blades, boots and bottles.',
        shop: 'stall',
      },
    },
    {
      type: 'Npc',
      name: 'pip',
      ...point(11, 9),
      properties: {
        object: 'Pip',
        speaker: 'Pip',
        text: 'You cannot catch me!',
        movement: 'wander',
        area: 'meadow',
        speed: 3,
      },
    },
    { type: 'Area', name: 'meadow', ...cells(9, 8, 5, 3) },
    { type: 'SavePoint', name: 'lamp', ...tile('lamp', 9, 6), properties: { heal: true } },
  ],
);

map(
  ['./rpg-kit/scenes/cellar/cellar.tilemap.json'],
  'The old cellar',
  [
    '##########',
    '#________#',
    '#________#',
    '#__##____#',
    '#________#',
    '#________#',
    '####D#####',
    '##########',
  ],
  [
    { type: 'Spawn', name: 'stairs', ...point(4, 5), properties: { facing: 'up' } },
    {
      type: 'Door',
      name: 'stairs-up',
      ...cells(4, 6),
      properties: { to: 'village', spawn: 'cellar-door' },
    },
    {
      type: 'Event',
      name: 'moth',
      ...cells(5, 2, 4, 1),
      properties: { script: 'moth', trigger: 'touch', once: true },
    },
    {
      type: 'Chest',
      name: 'bell',
      ...tile('chest', 8, 1),
      properties: { item: 'bell', openTile: id('open') },
    },
  ],
);

// The docs example of events (docs/examples/rpg/village).
map(
  ['../../docs/examples/rpg/village/fen.tilemap.json'],
  'Low Fen',
  [
    'TTTTTTTTTTTTTTTT                ',
    'T..^^^...f.....T        ########',
    'T..^^^.........T        #______#',
    'T..#D#...,,,,,.T        #______#',
    'T...,....,...,.T        #______#',
    'T...,,,,,,,,,,.T        ####D###',
    'T~~...,.....f..T                ',
    'T~~~..,........T                ',
    'TTTTTTTTTTTTTTTT                ',
  ],
  [
    { type: 'Spawn', name: 'start', ...point(6, 6), properties: { facing: 'up' } },
    { type: 'Spawn', name: 'doorstep', ...point(4, 4), properties: { facing: 'down' } },
    {
      type: 'Door',
      name: 'house',
      ...cells(4, 3),
      properties: { key: 'key', text: 'Locked. Orla may know more.', spawn: 'inside' },
    },
    { type: 'Spawn', name: 'inside', ...point(28, 4), properties: { facing: 'up' } },
    { type: 'Door', name: 'way-out', ...cells(28, 5), properties: { spawn: 'doorstep' } },
    {
      type: 'Chest',
      name: 'inside-chest',
      ...tile('chest', 30, 2),
      properties: { money: 30, openTile: id('open') },
    },
    {
      type: 'Sign',
      name: 'sign',
      ...tile('sign', 8, 4),
      properties: { text: 'Low Fen. Mind the water after dark.' },
    },
    {
      type: 'Chest',
      name: 'chest',
      ...tile('chest', 13, 6),
      properties: { item: 'tonic', count: 2, openTile: id('open') },
    },
    {
      type: 'Npc',
      name: 'orla',
      ...point(6, 3),
      properties: { object: 'Orla', script: 'orla', speaker: 'Orla', portrait: 'orla' },
    },
    {
      type: 'Npc',
      name: 'pip',
      ...point(9, 3),
      properties: {
        object: 'Pip',
        speaker: 'Pip',
        text: 'Round and round!',
        movement: 'route',
        route: 'lane',
        speed: 3,
      },
    },
    {
      type: 'Route',
      name: 'lane',
      shape: 'polygon',
      x: 0,
      y: 0,
      points: [point(9, 3), point(13, 3), point(13, 5), point(9, 5)].map(({ x, y }) => [x, y]),
    },
  ],
  '@assets/fen-tiles.png',
);

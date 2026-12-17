// Generates the placeholder pixel art, sounds, music and maps of templates/rpg (CC0, made here).
// Run: node e2e/fixtures/generate-rpg-assets.mjs && pnpm prettier --write templates/rpg/scenes templates/rpg/objects
// The maps are written once from the drawings at the end of this file; edit them afterwards in the
// tile map editor of the VS Code extension, or here and run again. Music needs ffmpeg.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const require = createRequire(new URL('../../packages/cli/package.json', import.meta.url));
const { PNG } = require('pngjs');
const root = join(import.meta.dirname, '../../templates/rpg');
const write = (path, data) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), data);
};

// ---------------------------------------------------------------------------------------------
// Drawing. Everything is drawn on a coarse grid, then each dot becomes `scale` pixels.

const INK = 0x2b2233;
/** The same noise on every run. */
const noise = (x, y, seed = 0) => {
  let h = Math.imul(x * 374761393 + y * 668265263 + seed * 2147483647, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const mix = (a, b, t) =>
  [16, 8, 0].reduce((sum, s) => {
    const from = (a >> s) & 255;
    return sum | (Math.round(from + (((b >> s) & 255) - from) * t) << s);
  }, 0);
const darker = (color, t = 0.3) => mix(color, INK, t);
const lighter = (color, t = 0.3) => mix(color, 0xfff4d8, t);

class Canvas {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.dots = new Array(width * height).fill(-1);
  }
  get(x, y) {
    return x < 0 || y < 0 || x >= this.width || y >= this.height
      ? -1
      : this.dots[y * this.width + x];
  }
  dot(x, y, color) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x >= 0 && y >= 0 && x < this.width && y < this.height)
      this.dots[y * this.width + x] = color;
  }
  rect(x, y, width, height, color) {
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) this.dot(x + i, y + j, color);
  }
  /** Every dot of an area for which `pick` gives a color. */
  fill(x, y, width, height, pick) {
    for (let j = 0; j < height; j++)
      for (let i = 0; i < width; i++) {
        const color = pick(i, j);
        if (color !== undefined) this.dot(x + i, y + j, color);
      }
  }
  ellipse(cx, cy, rx, ry, color) {
    this.fill(Math.floor(cx - rx), Math.floor(cy - ry), 2 * rx + 2, 2 * ry + 2, (i, j) => {
      const dx = (Math.floor(cx - rx) + i + 0.5 - cx) / rx;
      const dy = (Math.floor(cy - ry) + j + 0.5 - cy) / ry;
      return dx * dx + dy * dy <= 1
        ? typeof color === 'function'
          ? color(dx, dy)
          : color
        : undefined;
    });
  }
  /** A round thing lit from the top left, in three tones. */
  ball(cx, cy, rx, ry, color) {
    this.ellipse(cx, cy, rx, ry, (dx, dy) => {
      const light = -dx * 0.6 - dy * 0.8;
      return light > 0.45 ? lighter(color, 0.35) : light < -0.4 ? darker(color, 0.3) : color;
    });
  }
  line(x0, y0, x1, y1, color, thick = 1) {
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2) || 1;
    for (let i = 0; i <= steps; i++)
      this.rect(
        Math.round(x0 + ((x1 - x0) * i) / steps - (thick - 1) / 2),
        Math.round(y0 + ((y1 - y0) * i) / steps - (thick - 1) / 2),
        thick,
        thick,
        color,
      );
  }
  /** Rows of letters, each standing for a color. */
  text(x, y, rows, palette) {
    rows.forEach((row, j) =>
      [...row].forEach((letter, i) => {
        if (letter === '.') return;
        if (palette[letter] === undefined) throw new Error(`unknown color "${letter}"`);
        this.dot(x + i, y + j, palette[letter]);
      }),
    );
  }
  paste(other, x, y, flip = false) {
    for (let j = 0; j < other.height; j++)
      for (let i = 0; i < other.width; i++) {
        const color = other.get(flip ? other.width - 1 - i : i, j);
        if (color >= 0) this.dot(x + i, y + j, color);
      }
  }
  /** A dark line around everything drawn. */
  outline(color = INK) {
    const around = [];
    for (let y = 0; y < this.height; y++)
      for (let x = 0; x < this.width; x++)
        if (
          this.get(x, y) < 0 &&
          (this.get(x - 1, y) >= 0 ||
            this.get(x + 1, y) >= 0 ||
            this.get(x, y - 1) >= 0 ||
            this.get(x, y + 1) >= 0)
        )
          around.push([x, y]);
    for (const [x, y] of around) this.dot(x, y, color);
    return this;
  }
  save(path, scale = 2) {
    const png = new PNG({ width: this.width * scale, height: this.height * scale });
    for (let y = 0; y < png.height; y++)
      for (let x = 0; x < png.width; x++) {
        const color = this.get(Math.floor(x / scale), Math.floor(y / scale));
        if (color < 0) continue;
        png.data.set([color >> 16, (color >> 8) & 255, color & 255, 255], (y * png.width + x) * 4);
      }
    write(path, PNG.sync.write(png, { colorType: 6 }));
  }
}

// ---------------------------------------------------------------------------------------------
// Tiles of the three maps: 16 dots (32 px), 16 in a row.

const T = 16;
const GRASS = 0x79ab5e;
const PATH = 0xdcbb82;
const WATER = 0x4b90b2;
const CAVE = 0x645d76;
const ROCK = 0x8c8577;
/** Sides of a terrain tile: the same bits as `terrains` in a `.tilemap.json`. */
const SIDES = [
  [1, 0, -1],
  [4, 1, 0],
  [16, 0, 1],
  [64, -1, 0],
];
/** The 16 tiles of a terrain, by which of its four sides go on. */
const MASKS = Array.from({ length: 16 }, (_, i) =>
  SIDES.reduce((mask, [bit], side) => mask | (i & (1 << side) ? bit : 0), 0),
);

const NAMES = [
  ['grass', 'grass-2', 'tuft', 'flowers', 'flowers-2', 'fence', 'fence-post', 'barrel'],
  MASKS.map((m) => `path-${m}`),
  MASKS.map((m) => `water-${m}`),
  MASKS.map((m) => `water2-${m}`),
  ['a', 'b'].flatMap((k) => [
    ...['roof-l', 'roof', 'roof-r', 'wall-l', 'wall', 'wall-r', 'door'].map((n) => `${k}-${n}`),
    `${k}-eave`,
  ]),
  MASKS.map((m) => `rock-${m}`),
  ['face', 'face-2', 'mouth', 'cave', 'cave-2', 'cave-3', 'rubble', 'moss', 'exit'],
  ['chest', 'open', 'sign', 'stone', 'crate'],
];
const sheet = new Canvas(16 * T, NAMES.length * T);
const tileId = {};
NAMES.forEach((row, r) => row.forEach((name, c) => (tileId[name] = r * 16 + c + 1)));
const id = (name) => {
  if (!tileId[name]) throw new Error(`no tile "${name}"`);
  return tileId[name];
};
/** Draws one tile: `pick(x, y)` gives the color of each dot, then `more(x, y)` adds to it. */
const tile = (name, pick, more = () => {}) => {
  const x = ((id(name) - 1) % 16) * T;
  const y = Math.floor((id(name) - 1) / 16) * T;
  sheet.fill(x, y, T, T, pick);
  more(x, y);
};

const grass = (seed) => (x, y) => {
  const n = noise(x, y, seed);
  return n > 0.965 ? lighter(GRASS, 0.22) : n < 0.04 ? darker(GRASS, 0.16) : GRASS;
};
const blade = (x, y, color = darker(GRASS, 0.28)) => {
  sheet.rect(x, y - 2, 1, 3, color);
  sheet.rect(x + 2, y - 1, 1, 2, color);
};
tile('grass', grass(1), (x, y) => blade(x + 4, y + 11));
tile('grass-2', grass(2));
tile('tuft', grass(3), (x, y) => {
  blade(x + 3, y + 5);
  blade(x + 9, y + 12);
  blade(x + 11, y + 4, lighter(GRASS, 0.4));
});
const flower = (x, y, color) => {
  for (const [dx, dy] of [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ])
    sheet.dot(x + dx, y + dy, color);
  sheet.dot(x, y, 0xf6d365);
  sheet.dot(x, y + 2, darker(GRASS, 0.35));
};
tile('flowers', grass(4), (x, y) => {
  flower(x + 4, y + 4, 0xf4efe2);
  flower(x + 11, y + 10, 0xe58fa8);
});
tile('flowers-2', grass(5), (x, y) => {
  flower(x + 11, y + 4, 0xb695dd);
  flower(x + 4, y + 10, 0xf4efe2);
  flower(x + 13, y + 13, 0xb695dd);
});
tile('fence', grass(2), (x, y) => {
  sheet.rect(x, y + 6, T, 2, 0xa97b4f);
  sheet.rect(x, y + 8, T, 1, 0x6e4a33);
  sheet.rect(x, y + 11, T, 1, 0xa97b4f);
  sheet.rect(x, y + 12, T, 1, 0x6e4a33);
  for (const px of [3, 11]) {
    sheet.rect(x + px, y + 3, 3, 12, 0xbd8d5d);
    sheet.rect(x + px + 2, y + 3, 1, 12, 0x6e4a33);
  }
});
tile('fence-post', grass(2), (x, y) => {
  sheet.rect(x + 6, y + 3, 3, 12, 0xbd8d5d);
  sheet.rect(x + 8, y + 3, 1, 12, 0x6e4a33);
});

/** How far a dot is inside a terrain: 0 on its border, less outside. Corners are round. */
const inside = (mask, x, y, seed) => {
  const gap = [1, 4, 16, 64].map((bit) => !(mask & bit));
  const wave = (n) => (noise(n >> 1, seed, 9) > 0.5 ? 1 : 0);
  const d = [
    gap[0] ? y - 2 - wave(x) : 99,
    gap[1] ? T - 3 - x - wave(y) : 99,
    gap[2] ? T - 3 - y - wave(x + 7) : 99,
    gap[3] ? x - 2 - wave(y + 5) : 99,
  ];
  const round = (a, b) => (d[a] < 4 && d[b] < 4 ? 4 - Math.hypot(4 - d[a], 4 - d[b]) : 99);
  return Math.min(...d, round(0, 1), round(1, 2), round(2, 3), round(3, 0));
};
for (const mask of MASKS) {
  tile(`path-${mask}`, (x, y) => {
    const d = inside(mask, x, y, 3);
    if (d < 0) return grass(1)(x, y);
    if (d < 1) return darker(PATH, 0.28);
    const n = noise(x, y, mask);
    return n > 0.95 ? lighter(PATH, 0.4) : n < 0.06 ? darker(PATH, 0.16) : PATH;
  });
  for (const frame of [1, 2])
    tile(`water${frame === 2 ? '2' : ''}-${mask}`, (x, y) => {
      const d = inside(mask, x, y, 5);
      if (d < -1) return grass(1)(x, y);
      if (d < 0) return darker(GRASS, 0.35);
      if (d < 1) return lighter(WATER, 0.45);
      const ripple = (x + frame * 3 + (y >> 2) * 5) % 16;
      return y % 5 === 2 && ripple < 4 ? lighter(WATER, 0.3) : d < 3 ? WATER : darker(WATER, 0.1);
    });
  tile(`rock-${mask}`, (x, y) => {
    const d = Math.min(
      mask & 1 ? 99 : y,
      mask & 4 ? 99 : T - 1 - x,
      mask & 16 ? 99 : T - 1 - y,
      mask & 64 ? 99 : x,
    );
    const top = 0x3b3549;
    if (d < 1) return lighter(top, 0.35);
    if (d < 2) return lighter(top, 0.18);
    return noise(x >> 1, y >> 1, 12) > 0.93 ? lighter(top, 0.08) : top;
  });
}

// Houses: `a` for Thistledown, `b` for Cairnmouth.
for (const [kind, roof, wall, beam] of [
  ['a', 0xc46a50, 0xeeddb8, 0x8a5a3c],
  ['b', 0x5d7391, 0xa8a296, 0x5c5660],
]) {
  const shingles = (x, y) => {
    const row = y >> 2;
    if (y % 4 === 3) return darker(roof, 0.35);
    return (x + row * 3) % 6 === 0 ? darker(roof, 0.2) : y % 4 === 0 ? lighter(roof, 0.18) : roof;
  };
  const edge = (side) => (x, y) => {
    const k = side < 0 ? x : T - 1 - x;
    return k === 0 ? INK : k < 3 ? darker(roof, 0.25) : shingles(x, y);
  };
  tile(`${kind}-roof-l`, edge(-1));
  tile(`${kind}-roof`, shingles);
  tile(`${kind}-roof-r`, edge(1));
  tile(`${kind}-eave`, shingles, (x, y) => {
    // A chimney.
    sheet.rect(x + 5, y + 2, 7, 10, INK);
    sheet.rect(x + 6, y + 3, 5, 8, 0x9a8f86);
    sheet.rect(x + 6, y + 3, 5, 2, 0xc4b9ac);
    sheet.rect(x + 9, y + 5, 2, 6, 0x7b7169);
  });
  const plaster = (x, y) => {
    if (y < 2) return darker(roof, 0.55);
    if (y === 2) return darker(wall, 0.3);
    if (y > 13) return darker(ROCK, y === 15 ? 0.45 : 0.15);
    if (kind === 'b') {
      const brick = (x + ((y >> 2) % 2) * 4) % 8;
      return brick === 0 || y % 4 === 1 ? darker(wall, 0.22) : wall;
    }
    return noise(x, y, 30) > 0.95 ? darker(wall, 0.1) : wall;
  };
  const post = (side) => (x, y) => {
    const k = side < 0 ? x : T - 1 - x;
    return k === 0 ? INK : k < 3 && y > 2 && y < 14 ? beam : plaster(x, y);
  };
  tile(`${kind}-wall-l`, post(-1));
  tile(`${kind}-wall-r`, post(1));
  tile(`${kind}-wall`, plaster, (x, y) => {
    sheet.rect(x + 3, y + 4, 10, 8, beam);
    sheet.rect(x + 4, y + 5, 8, 6, 0x6fa3b8);
    sheet.rect(x + 4, y + 5, 3, 2, 0xbfe0e4);
    sheet.rect(x + 8, y + 5, 1, 6, beam);
    sheet.rect(x + 2, y + 12, 12, 1, lighter(beam, 0.3));
  });
  tile(`${kind}-door`, plaster, (x, y) => {
    sheet.rect(x + 3, y + 3, 10, 13, INK);
    sheet.rect(x + 4, y + 4, 8, 12, beam);
    for (const px of [6, 9]) sheet.rect(x + px, y + 4, 1, 12, darker(beam, 0.35));
    sheet.rect(x + 4, y + 4, 8, 1, lighter(beam, 0.3));
    sheet.dot(x + 10, y + 10, 0xf2c46d);
  });
}

// Rock faces and the floor of the Hollow.
const face = (seed) => (x, y) => {
  if (y < 1) return lighter(ROCK, 0.25);
  if (y > 13) return darker(ROCK, 0.6);
  const crack = (x + (noise(x >> 2, y >> 2, seed) > 0.5 ? 2 : 0) + (y >> 2) * 3) % 7;
  return darker(ROCK, crack === 0 ? 0.5 : y > 9 ? 0.34 : noise(x, y, seed) > 0.88 ? 0.08 : 0.2);
};
tile('face', face(1));
tile('face-2', face(2));
tile('mouth', face(1), (x, y) => {
  sheet.ellipse(x + 8, y + 9, 7, 8, 0x4a4254);
  sheet.rect(x + 1, y + 9, 14, 7, 0x4a4254);
  sheet.ellipse(x + 8, y + 10, 5.5, 7, 0x1a1522);
  sheet.rect(x + 3, y + 10, 11, 6, 0x1a1522);
});
const cave = (seed) => (x, y) => {
  const n = noise(x, y, seed);
  return n > 0.96 ? lighter(CAVE, 0.2) : n < 0.05 ? darker(CAVE, 0.25) : CAVE;
};
tile('cave', cave(1));
tile('cave-2', cave(2), (x, y) => {
  sheet.line(x + 3, y + 4, x + 7, y + 7, darker(CAVE, 0.3));
  sheet.line(x + 7, y + 7, x + 6, y + 12, darker(CAVE, 0.3));
});
tile('cave-3', cave(3), (x, y) => {
  sheet.ball(x + 5, y + 10, 2, 1.5, lighter(CAVE, 0.15));
  sheet.ball(x + 11, y + 5, 1.5, 1.5, lighter(CAVE, 0.1));
});
tile('moss', cave(4), (x, y) => {
  sheet.fill(x, y, T, T, (i, j) =>
    noise(i >> 1, j >> 1, 41) > 0.45 && Math.hypot(i - 8, j - 8) < 7
      ? noise(i, j, 42) > 0.7
        ? 0x86b06a
        : 0x5f8a5c
      : undefined,
  );
});
const boulder = (x, y) => {
  sheet.ellipse(x + 8, y + 13, 6.5, 2, 0x3a3346);
  sheet.ball(x + 7, y + 9, 5.5, 4.5, ROCK);
  sheet.ball(x + 11, y + 11, 3, 2.5, darker(ROCK, 0.1));
};
tile('rubble', cave(5), boulder);
tile('exit', (x, y) => mix(0xd7d2c4, CAVE, Math.max(0, 1 - y / 12)));
tile('stone', grass(2), boulder);

const object = (name, draw) => {
  const c = new Canvas(T, T);
  draw(c);
  tile(
    name,
    () => undefined,
    (x, y) => sheet.paste(c.outline(), x, y),
  );
};
const WOOD = 0xa8703f;
object('chest', (c) => {
  c.rect(2, 4, 12, 10, WOOD);
  c.rect(2, 4, 12, 4, lighter(WOOD, 0.25));
  c.rect(2, 8, 12, 1, INK);
  c.rect(2, 12, 12, 2, darker(WOOD, 0.3));
  for (const x of [3, 12]) c.rect(x, 4, 1, 10, 0xd9b45e);
  c.rect(7, 7, 2, 3, 0xf2d078);
});
object('open', (c) => {
  c.rect(2, 2, 12, 5, darker(WOOD, 0.15));
  c.rect(3, 3, 10, 3, darker(WOOD, 0.45));
  c.rect(2, 7, 12, 3, 0x1d1620);
  c.rect(2, 10, 12, 4, WOOD);
  c.rect(2, 12, 12, 2, darker(WOOD, 0.3));
  for (const x of [3, 12]) c.rect(x, 10, 1, 4, 0xd9b45e);
});
object('sign', (c) => {
  c.rect(7, 9, 2, 6, darker(WOOD, 0.2));
  c.rect(2, 2, 12, 7, lighter(WOOD, 0.15));
  c.rect(2, 8, 12, 1, darker(WOOD, 0.3));
  c.rect(4, 4, 8, 1, darker(WOOD, 0.45));
  c.rect(4, 6, 5, 1, darker(WOOD, 0.45));
});
object('barrel', (c) => {
  c.ellipse(8, 9, 5, 6, WOOD);
  c.rect(3, 6, 10, 1, 0x8f8f9c);
  c.rect(3, 11, 10, 1, 0x8f8f9c);
  c.ellipse(8, 4, 4, 1.6, lighter(WOOD, 0.3));
});
object('crate', (c) => {
  c.rect(2, 4, 12, 10, lighter(WOOD, 0.1));
  for (const y of [4, 13]) c.rect(2, y, 12, 1, darker(WOOD, 0.2));
  for (const x of [2, 13]) c.rect(x, 4, 1, 10, darker(WOOD, 0.2));
  c.line(3, 5, 12, 12, darker(WOOD, 0.3));
});
sheet.save('assets/tiles.png');

// Trees: taller than a cell, so they stand in the sorted layer. 24 × 32 dots each.
const TALL = { tree: 1, 'tree-2': 2, pine: 3, spike: 4 };
const tall = new Canvas(24 * 4, 32);
const plant = (name, draw) => {
  const c = new Canvas(24, 32);
  draw(c);
  tall.paste(c.outline(), (TALL[name] - 1) * 24, 0);
};
const leafy = (leaf, shift) => (c) => {
  c.rect(10, 22, 4, 8, 0x8a5e43);
  c.rect(13, 22, 1, 8, 0x5f3f33);
  for (const [x, y, r] of [
    [7, 16, 5.5],
    [17, 16, 5.5],
    [12, 18, 6],
    [8 + shift, 10, 5.5],
    [16, 9, 5.5],
    [12, 6, 5],
  ])
    c.ball(x, y, r, r * 0.9, leaf);
  for (let i = 0; i < 14; i++) {
    const x = 3 + Math.floor(noise(i, 1, 7 + shift) * 18);
    const y = 3 + Math.floor(noise(i, 2, 7 + shift) * 17);
    if (c.get(x, y) >= 0) c.dot(x, y, i % 2 ? lighter(leaf, 0.45) : darker(leaf, 0.35));
  }
};
plant('tree', leafy(0x5a9453, 0));
plant('tree-2', leafy(0xd49a4e, 1));
plant('pine', (c) => {
  c.rect(10, 25, 4, 5, 0x7b5341);
  for (const [y, w] of [
    [3, 4],
    [9, 7],
    [16, 10],
  ])
    for (let j = 0; j < 10; j++) {
      const half = Math.min(w, 1 + (j * w) / 8);
      for (let i = -half; i < half; i++)
        c.dot(12 + i, y + j, i < -half / 3 ? 0x5c9070 : j > 7 ? 0x2f5a50 : 0x41765f);
    }
});
plant('spike', (c) => {
  for (let j = 0; j < 22; j++) {
    const half = 1 + (j * 6) / 22;
    for (let i = -half; i < half; i++)
      c.dot(
        12 + i,
        8 + j,
        i < -half / 4 ? lighter(0x6d6680, 0.2) : i > half / 2 ? 0x443d55 : 0x6d6680,
      );
  }
});
tall.save('assets/trees.png');

// ---------------------------------------------------------------------------------------------
// People, 16 × 24 dots: standing and two steps, seen from the front, the back and the side.

const HEAD = {
  down: [
    '.....hhhhhh.....',
    '...hhhhhhhhhh...',
    '...hhhhhhhhhh...',
    '...hhHHHHHHhh...',
    '...hssssssssh...',
    '...ssessssess...',
    '...ssessssesS...',
    '....ssssssSS....',
    '.....SSSSSS.....',
  ],
  up: [
    '.....hhhhhh.....',
    '...hhhhhhhhhh...',
    '...hhhhhhhhhh...',
    '...hhhhhhhhhh...',
    '...hhhhhhhhhH...',
    '...hhhhhhhhhH...',
    '...hhhhhhhhHH...',
    '....hhhhHHHH....',
    '.....HHHHHH.....',
  ],
  side: [
    '.....hhhhhh.....',
    '...hhhhhhhhhh...',
    '...hhhhhhhhhh...',
    '...hhhhhHHHHh...',
    '...hhhhHsssss...',
    '...hhhHsssses...',
    '...hhhHsssses...',
    '....hHsssssS....',
    '.....SSSSSS.....',
  ],
};
const BODY = {
  down: [
    '....cccccccc....',
    '...cccccccccC...',
    '...cCcccccCcC...',
    '...sCcccccCCs...',
    '....bbbbbbbb....',
    '....llllllll....',
  ],
  up: [
    '....cccccccc....',
    '...cccccccccC...',
    '...cCcccccCcC...',
    '...sCcccccCCs...',
    '....bbbbbbbb....',
    '....llllllll....',
  ],
  side: [
    '.....cccccC.....',
    '.....cccccC.....',
    '.....ccCCcC.....',
    '.....ccCssC.....',
    '.....bbbbbb.....',
    '.....llllll.....',
  ],
};
const LEGS = {
  down: [
    ['....lll..lll....', '....ooo..ooo....'],
    ['....lll..lll....', '....ooo..LLL....', '.........ooo....'],
    ['....lll..lll....', '....LLL..ooo....', '....ooo.........'],
  ],
  side: [
    ['......llL.......', '......oooo......'],
    ['....lll.LLL.....', '...ooo...ooo....'],
    ['.....llLL.......', '.....oooo.......'],
  ],
};
LEGS.up = LEGS.down;

/** Draws someone looking one way. `extras` adds a hat, a beard or a scarf to that view. */
function figure(look, view, step) {
  const {
    hair,
    skin = 0xf0c29a,
    coat,
    legs = 0x4d4a63,
    boots = 0x5e4238,
    belt = darker(coat, 0.4),
  } = look;
  const c = new Canvas(16, 24);
  const palette = {
    h: hair,
    H: darker(hair, 0.28),
    s: skin,
    S: darker(skin, 0.18),
    e: INK,
    c: coat,
    C: darker(coat, 0.25),
    b: belt,
    l: legs,
    L: darker(legs, 0.25),
    o: boots,
  };
  // The body goes down a little on each step.
  const y = (look.small ? 7 : 5) + (step ? 1 : 0);
  const body = look.small ? BODY[view].filter((_, i) => i !== 1 && i !== 2) : BODY[view];
  const feet = look.small ? 18 : 20;
  c.text(0, feet, LEGS[view][step], palette);
  c.text(0, y + 9, body, palette);
  c.text(0, y, HEAD[view], palette);
  look.extras?.(c, view, y, palette);
  return c.outline();
}

const PEOPLE = {
  ilka: {
    hair: 0xa8503c,
    coat: 0x3f7f93,
    legs: 0x4d4a63,
    extras: (c, view, y) => {
      // A red scarf, its end in the wind, and a tail of hair.
      c.rect(view === 'side' ? 5 : 4, y + 8, view === 'side' ? 6 : 8, 2, 0xe8b04a);
      if (view === 'side') {
        c.rect(2, y + 9, 3, 2, 0xe8b04a);
        c.rect(1, y + 4, 2, 4, 0xa8503c);
      }
      if (view === 'up') {
        c.rect(7, y + 7, 2, 5, 0x8c3f33);
        c.rect(10, y + 10, 2, 4, 0xd0973a);
      }
    },
  },
  osk: {
    hair: 0x3a3038,
    skin: 0xc98f66,
    coat: 0x9a5a3c,
    legs: 0x5d5346,
    extras: (c, view, y) => {
      c.rect(3, y + 2, 10, 2, 0x6d8f5a);
      if (view === 'down') c.rect(4, y + 7, 8, 2, 0x3a3038);
      if (view === 'side') c.rect(7, y + 7, 5, 2, 0x3a3038);
      // Wide shoulders.
      if (view !== 'side') {
        c.rect(2, y + 10, 1, 3, 0x9a5a3c);
        c.rect(13, y + 10, 1, 3, 0x6e4030);
      }
    },
  },
  nim: {
    hair: 0x59497f,
    coat: 0x7c63ab,
    legs: 0x3d3a52,
    extras: (c, view, y) => {
      // A hood with a little lamp.
      if (view !== 'up') {
        const x = view === 'side' ? 10 : 7;
        c.rect(x, y + 1, 2, 2, 0xffe08a);
      }
    },
  },
  haskel: {
    hair: 0xd6d0cf,
    coat: 0x8b5d83,
    legs: 0x6c4667,
    extras: (c, view, y) => {
      c.ellipse(view === 'side' ? 4 : 8, y - 1, 2.6, 2, 0xd6d0cf);
      c.rect(view === 'side' ? 5 : 4, y + 13, view === 'side' ? 6 : 8, 3, 0x8b5d83);
      if (view !== 'side') c.rect(6, y + 10, 4, 5, view === 'down' ? 0xefe4cf : 0x7a5073);
    },
  },
  jory: {
    hair: 0x6f4a2f,
    skin: 0xe2ae83,
    coat: 0x5f9a68,
    extras: (c, view, y) => {
      c.rect(1, y + 2, 14, 2, 0xe3c377);
      c.rect(1, y + 3, 14, 1, 0xb28f4c);
      c.rect(4, y - 1, 8, 3, 0xe3c377);
      c.rect(4, y + 1, 8, 1, 0xb5543f);
      if (view === 'down') c.rect(6, y + 10, 4, 5, 0xf0e6d0);
    },
  },
  pim: { hair: 0xe0a24a, coat: 0xd26a5a, legs: 0x4f6a86, small: true },
  abel: {
    hair: 0x8d97a6,
    skin: 0xd9a27a,
    coat: 0x4f6690,
    legs: 0x43475c,
    extras: (c, view, y) => {
      // A helmet and a spear.
      c.rect(3, y + 3, 10, 1, 0x6c7585);
      c.rect(7, y - 2, 2, 2, 0xc9584a);
      const x = view === 'up' ? 1 : 14;
      c.rect(x, y - 1, 1, 17, 0x8a6246);
      c.rect(x, y - 3, 1, 2, 0xd7dde4);
    },
  },
  sela: {
    hair: 0x2f3d3a,
    skin: 0xa97250,
    coat: 0x4c8c7c,
    legs: 0x35655b,
    extras: (c, view, y) => {
      if (view === 'down') for (const x of [2, 13]) c.rect(x, y + 3, 1, 8, 0x2f3d3a);
      if (view === 'up') c.rect(4, y + 8, 8, 5, 0x2f3d3a);
      if (view === 'side') c.rect(3, y + 7, 3, 5, 0x2f3d3a);
      c.rect(view === 'side' ? 5 : 4, y + 13, view === 'side' ? 6 : 8, 3, 0x4c8c7c);
      c.rect(5, y, 2, 1, 0xf2a7b5);
    },
  },
  berrin: {
    hair: 0xc98f66,
    skin: 0xd9a27a,
    coat: 0xc9a14e,
    extras: (c, view, y) => {
      if (view !== 'up')
        c.rect(view === 'side' ? 8 : 5, y + 7, view === 'side' ? 4 : 6, 1, 0x6b5140);
      c.rect(3, y + 5, 1, 2, 0x6b5140);
      if (view === 'down') c.rect(12, y + 5, 1, 2, 0x6b5140);
    },
  },
};
const VIEWS = ['down', 'up', 'side'];
const animation = (frames, fps) => (fps ? { frames, fps } : { frames });
const json = (path, data) => write(path, `${JSON.stringify(data, null, 2)}\n`);
/** The battle screen shows pictures, not scene objects: one image per fighter. */
const battler = (name, canvas, scale = 8) => canvas.save(`assets/battlers/${name}.png`, scale);

for (const [name, look] of Object.entries(PEOPLE)) {
  const strip = new Canvas(16 * 9, 24);
  VIEWS.forEach((view, v) =>
    [0, 1, 2].forEach((step) => strip.paste(figure(look, view, step), (v * 3 + step) * 16, 0)),
  );
  strip.save(`objects/${name}/${name}@32x48.png`);
  const walk = (from) => animation([from + 1, from, from + 2, from], 8);
  json(`objects/${name}/${name}.anim.json`, {
    source: `./${name}@32x48.png`,
    default: 'idle-down',
    // Between the feet, which stand a little under the middle of a cell.
    pivot: { x: 16, y: 38 },
    hitbox: { type: 'box', x: -10, y: -10, width: 20, height: 20 },
    animations: {
      'idle-down': animation([0]),
      'idle-up': animation([3]),
      'idle-side': animation([6]),
      'walk-down': walk(0),
      'walk-up': walk(3),
      'walk-side': walk(6),
    },
  });
  if (['ilka', 'osk', 'nim'].includes(name)) battler(name, figure(look, 'side', 0));
}

// ---------------------------------------------------------------------------------------------
// What lives in the Hollow. Each has two frames.

const CREATURES = {
  dustling: {
    size: [24, 22],
    draw(c, frame) {
      const b = frame;
      const dust = 0xc2ab8a;
      for (const [x, y, r] of [
        [5, 14 - b, 4],
        [19, 14 + b, 4],
        [8, 8 + b, 4.5],
        [16, 8, 4.5],
        [12, 12, 7.5],
        [7, 17, 3.5],
        [17, 17, 3.5],
      ])
        c.ball(x, y, r, r * 0.95, dust);
      for (const [x, y] of [
        [7, 10],
        [13, 10],
      ]) {
        c.rect(x, y, 3, 4, 0xfff6dc);
        c.rect(x, y + 1, 2, 3, INK);
      }
      c.line(6, 9, 9, 8, darker(dust, 0.6));
      c.line(13, 8, 16, 9, darker(dust, 0.6));
      c.rect(9, 16, 4, 1, darker(dust, 0.6));
    },
  },
  pebbleback: {
    size: [28, 22],
    draw(c, frame) {
      const skin = 0xd1ab7c;
      for (const x of [7, 19]) c.rect(x, 17, 4, 4 - (frame && x === 7 ? 1 : 0), darker(skin, 0.2));
      c.ball(4.5, 13 + frame, 4, 3.6, skin);
      c.rect(2, 12 + frame, 1, 2, INK);
      c.ball(15, 12, 10.5, 8, 0x7d8798);
      for (const [x, y, r] of [
        [10, 9, 3.4],
        [17, 7, 3.6],
        [22, 12, 3],
        [15, 14, 3.4],
      ])
        c.ball(x, y, r, r * 0.8, 0x98a2b0);
      c.rect(7, 18, 17, 1, darker(0x7d8798, 0.5));
      c.rect(17, 3, 4, 1, 0x86b06a);
      c.rect(15, 4, 4, 1, 0x86b06a);
    },
  },
  hush: {
    size: [36, 40],
    draw(c, frame) {
      const cloak = 0x5a5290;
      // Rags that float, a heavy cloak, a crown of stones, and a face that sleeps.
      for (const [x, y] of [
        [7, 33],
        [14, 36],
        [21, 35],
        [28, 33],
      ])
        c.ball(x, y - (frame ? (x % 2) * 2 : 0), 4, 5, darker(cloak, 0.25));
      c.ball(18, 24, 15, 13, cloak);
      c.ball(18, 16, 11, 11, lighter(cloak, 0.06));
      c.ellipse(16, 17, 7, 7.5, 0xefe5cf);
      c.ellipse(18, 18, 6, 7, 0xe0d2b8);
      c.ellipse(15.5, 16.5, 6.5, 7, 0xefe5cf);
      for (const x of [10, 17]) {
        c.rect(x, 16, 4, 1, INK);
        c.dot(x, 15, INK);
        c.dot(x + 3, 15, INK);
      }
      // One finger on the lips.
      c.rect(14, 20, 2, 7, 0xb9a6d6);
      c.rect(12, 25, 6, 4, 0xb9a6d6);
      c.rect(11, 21, 8, 1, 0x9a7f74);
      for (const [x, y] of [
        [10, 6],
        [15, 4],
        [21, 4],
        [26, 7],
      ])
        c.ball(x, y, 3, 2.8, ROCK);
      for (const [x, y] of [
        [6, 24],
        [30, 22],
        [26, 29],
      ])
        c.line(x, y, x + 2, y + 5, lighter(cloak, 0.3));
    },
  },
};
for (const [name, { size, draw }] of Object.entries(CREATURES)) {
  const [width, height] = [size[0] + 2, size[1] + 2];
  const strip = new Canvas(width * 2, height);
  [0, 1].forEach((frame) => {
    const drawn = new Canvas(...size);
    draw(drawn, frame);
    const framed = new Canvas(width, height);
    framed.paste(drawn, 1, 1);
    strip.paste(framed.outline(), frame * width, 0);
    if (frame === 0) battler(name, framed);
  });
  const pixels = `${width * 2}x${height * 2}`;
  strip.save(`objects/${name}/${name}@${pixels}.png`);
  json(`objects/${name}/${name}.anim.json`, {
    source: `./${name}@${pixels}.png`,
    default: 'idle',
    pivot: { x: width, y: height * 2 - 8 },
    hitbox: { type: 'box', x: -10, y: -10, width: 20, height: 20 },
    animations: { idle: animation([0, 1], 2.5) },
  });
}

// ---------------------------------------------------------------------------------------------
// Things: the save lamp, glowing stones, the mill.

const lamp = new Canvas(16 * 2, 32);
[0, 1].forEach((frame) => {
  const c = new Canvas(16, 32);
  c.rect(7, 12, 2, 17, 0x5b6274);
  c.rect(8, 12, 1, 17, 0x3f4556);
  c.rect(5, 28, 6, 2, 0x5b6274);
  c.rect(4, 4, 8, 9, 0xf7d47e);
  c.ellipse(8, 8.5, 2.5 + frame * 0.6, 3 + frame * 0.5, 0xfff6da);
  c.rect(3, 3, 10, 2, 0x5b6274);
  c.rect(5, 1, 6, 2, 0x5b6274);
  c.rect(3, 12, 10, 1, 0x5b6274);
  c.rect(4, 5, 1, 7, 0x7c8498);
  c.rect(11, 5, 1, 7, 0x3f4556);
  lamp.paste(c.outline(), frame * 16, 0);
});
lamp.save('objects/lamp/lamp@32x64.png');
json('objects/lamp/lamp.anim.json', {
  source: './lamp@32x64.png',
  default: 'lit',
  pivot: { x: 16, y: 52 },
  hitbox: { type: 'box', x: -10, y: -10, width: 20, height: 20 },
  animations: { lit: animation([0, 1], 3) },
});

const crystal = new Canvas(16, 20);
for (const [x, top, half, color] of [
  [4, 9, 2, 0x58b7c4],
  [12, 8, 2, 0x58b7c4],
  [8, 2, 3, 0x7fe0e0],
])
  for (let y = top; y < 18; y++) {
    const w = Math.min(half, (y - top) / 2 + 0.5);
    for (let i = -Math.ceil(w); i < w; i++)
      crystal.dot(x + i, y, i < 0 ? lighter(color, 0.35) : darker(color, 0.1));
  }
crystal.outline(0x23415a).save('objects/crystal/crystal.png');

const mill = new Canvas(64 * 4, 72);
for (let frame = 0; frame < 4; frame++) {
  const c = new Canvas(64, 72);
  for (let y = 24; y < 70; y++) {
    const half = 10 + ((y - 24) * 8) / 46;
    for (let i = -half; i < half; i++) {
      const plank = y % 6 === 0 || noise(Math.floor(i), y, 60) > 0.97;
      const base = i < -half * 0.5 ? 0xf6ead0 : i > half * 0.45 ? 0xc5b190 : 0xe6d5b2;
      c.dot(
        32 + i,
        y,
        y > 63 ? darker(ROCK, i > 4 ? 0.3 : 0.1) : plank ? darker(base, 0.14) : base,
      );
    }
  }
  c.rect(28, 56, 8, 14, 0x6e4a33);
  c.rect(29, 57, 6, 13, 0x8a5e43);
  c.rect(29, 40, 6, 7, 0x6e4a33);
  c.rect(30, 41, 4, 5, 0x6fa3b8);
  for (let y = 12; y < 25; y++) {
    const half = 2 + (y - 12) * 0.9;
    for (let i = -half; i < half; i++)
      c.dot(32 + i, y, y % 4 === 3 ? 0x8a4536 : i < -half / 3 ? 0xd98068 : 0xc46a50);
  }
  c.outline();
  const sails = new Canvas(64, 72);
  for (let arm = 0; arm < 4; arm++) {
    const angle = (arm * Math.PI) / 2 + (frame * Math.PI) / 8 + 0.2;
    const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
    for (let r = 7; r < 23; r += 0.5)
      for (let s = 0.5; s < 6; s += 0.5)
        sails.dot(
          32 + dx * r - dy * s,
          24 + dy * r + dx * s,
          Math.floor(r) % 5 === 0 || s > 5.2 ? 0xb88f5c : 0xf4ead2,
        );
    sails.line(32, 24, 32 + dx * 23, 24 + dy * 23, 0x7b5341);
  }
  sails.outline();
  sails.ball(32, 24, 2.6, 2.6, 0x6e4a33);
  c.paste(sails, 0, 0);
  mill.paste(c, frame * 64, 0);
}
mill.save('objects/mill/mill@128x144.png');
json('objects/mill/mill.anim.json', {
  source: './mill@128x144.png',
  default: 'still',
  pivot: { x: 64, y: 126 },
  hitbox: { type: 'box', x: -40, y: -12, width: 80, height: 24 },
  animations: { still: animation([0]), turn: animation([0, 1, 2, 3], 8) },
});

// ---------------------------------------------------------------------------------------------
// Portraits: 48 × 52 dots, five pixels each.

function portrait(
  name,
  {
    hair,
    skin = 0xf0c29a,
    coat,
    scarf,
    brow = darker(hair, 0.35),
    style,
    smile = 0,
    eye = 0x3b3350,
    old,
    beard,
  },
) {
  const c = new Canvas(48, 52);
  const shade = darker(skin, 0.16);
  if (style === 'long') c.ball(24, 26, 17, 21, hair);
  if (style === 'tail') c.ball(38, 30, 6, 11, hair);
  if (style === 'hood') c.ball(24, 22, 19, 21, hair);
  // Shoulders and neck.
  c.ball(24, 54, 22, 15, coat);
  c.rect(20, 34, 8, 8, shade);
  c.ellipse(24, 41, 6, 3, shade);
  if (scarf) {
    c.ball(24, 41, 12, 4.5, scarf);
    c.ball(33, 46, 4, 7, darker(scarf, 0.08));
  } else c.line(24, 42, 24, 52, darker(coat, 0.3), 2);
  // Head.
  for (const x of [11, 37]) if (style !== 'hood' && style !== 'long') c.ball(x, 24, 2.5, 3.5, skin);
  c.ellipse(24, 22, 13, 15, shade);
  c.ellipse(23.4, 21.4, 12.4, 14.4, skin);
  for (const x of [18, 30]) {
    c.ellipse(x, 24, 2.6, 3.2, 0xfffaf0);
    c.ellipse(x + 0.3, 24.4, 1.8, 2.6, eye);
    c.dot(x - 1, 22, 0xffffff);
    c.line(x - 3, 20, x + 2, 20, INK);
    c.line(x - 3, 17 + (x < 24 ? 1 : 0) * (smile < 0 ? 0 : 1), x + 2, 17, brow);
    if (old) c.line(x - 2, 29, x + 2, 29, shade);
  }
  c.rect(24, 27, 1, 2, darker(skin, 0.28));
  c.rect(21, 31, 6, 1, 0x9b5348);
  if (smile > 0) for (const x of [20, 27]) c.dot(x, 30, 0x9b5348);
  for (const x of [14, 33]) c.ellipse(x, 28, 2.2, 1.2, mix(skin, 0xe87a6a, 0.35));
  if (beard) {
    c.ellipse(24, 34, 10, 5.5, beard);
    c.rect(20, 31, 8, 1, 0x7b3f3a);
    c.line(17, 29, 31, 29, beard, 2);
  }
  // Hair over the forehead.
  if (style === 'hood') {
    c.fill(0, 0, 48, 30, (x, y) => {
      const out = ((x - 24) / 19) ** 2 + ((y - 22) / 21) ** 2;
      const hole = ((x - 24) / 13.5) ** 2 + ((y - 25) / 15.5) ** 2;
      return out <= 1 && hole > 1 ? (x < 18 ? lighter(hair, 0.2) : hair) : undefined;
    });
    c.ellipse(24, 8, 3.5, 3, 0x8f8f9c);
    c.ellipse(24, 8, 2.4, 2, 0xffe08a);
  } else if (style === 'bald') {
    for (const x of [11, 36]) c.rect(x, 15, 2, 8, hair);
  } else {
    c.fill(8, 2, 32, 22, (i, j) => {
      const [x, y] = [i + 8, j + 2];
      const round = ((x - 24) / 15) ** 2 + ((y - 19) / 16) ** 2 <= 1;
      const fringe =
        14 + 3 * Math.sin(x * 0.55) - Math.abs(x - 26) * (style === 'bun' ? 0.35 : 0.1);
      const side = Math.abs(x - 24) > 11 && y < 23;
      if (!round || (y > fringe && !side)) return undefined;
      return y < 8 && x < 24 ? lighter(hair, 0.25) : y > fringe - 2 ? darker(hair, 0.2) : hair;
    });
  }
  if (style === 'bun') c.ball(24, 3, 6, 4, hair);
  if (style === 'band') c.fill(9, 10, 30, 4, (i) => (i < 12 ? 0x86a871 : 0x6d8f5a));
  if (style === 'hat') {
    c.ball(24, 7, 11, 7, 0xe3c377);
    c.rect(13, 9, 22, 2, 0xb5543f);
    c.ellipse(24, 12, 21, 3, 0xe3c377);
    c.ellipse(24, 13.4, 19, 1.6, 0xb28f4c);
  }
  if (style === 'long') c.ball(34, 9, 3, 3, 0xf2a7b5);
  c.outline().save(`assets/portraits/${name}-face.png`, 5);
}
portrait('ilka', { hair: 0xa8503c, coat: 0x3f7f93, scarf: 0xe8b04a, style: 'tail', smile: 1 });
portrait('osk', { hair: 0x3a3038, skin: 0xc98f66, coat: 0x9a5a3c, style: 'band', beard: 0x3a3038 });
portrait('nim', { hair: 0x6a5796, coat: 0x7c63ab, style: 'hood', smile: 1, brow: 0x463a66 });
portrait('haskel', { hair: 0xd6d0cf, coat: 0x8b5d83, style: 'bun', old: true, scarf: 0xefe4cf });
portrait('jory', { hair: 0x6f4a2f, skin: 0xe2ae83, coat: 0x5f9a68, style: 'hat', smile: 1 });
portrait('sela', { hair: 0x2f3d3a, skin: 0xa97250, coat: 0x4c8c7c, style: 'long', smile: 1 });

// ---------------------------------------------------------------------------------------------
// The ground of the first battle, and the board of the second one.

const cavern = new Canvas(160, 90);
cavern.fill(0, 0, 160, 90, (x, y) => {
  const floor = 36 + 2 * Math.sin(x / 9);
  if (y > floor) {
    const glow = Math.max(0, 1 - Math.hypot((x - 80) / 85, (y - 60) / 30));
    const base = mix(0x3b3550, 0x6f6688, glow);
    return noise(x >> 1, y, 3) > 0.95 ? darker(base, 0.2) : base;
  }
  const hang = 8 + 7 * noise(x >> 3, 0, 5) + ((x % 8) - 4) ** 2 * -0.5;
  if (y < hang) return 0x15111f;
  const back = 24 + 4 * Math.sin(x / 13 + 1) + 4 * noise(x >> 2, 0, 8);
  return y > back ? 0x2a2440 : mix(0x1d182b, 0x3a3560, (y - 12) / 46);
});
for (const [x, y] of [
  [14, 32],
  [70, 30],
  [147, 31],
])
  for (let j = 0; j < 9; j++)
    cavern.rect(
      x - Math.floor(j / 4),
      y + j,
      1 + Math.floor(j / 2),
      1,
      j % 3 ? 0x58b7c4 : 0x8fe6e4,
    );
cavern.save('assets/battlers/cavern.png', 8);

// A floor tile is a diamond of 32 × 16 dots with 8 dots of side under it.
const FLOORS = ['stone', 'stone-2', 'moss', 'rubble', 'draft', 'root'];
const floors = new Canvas(32 * FLOORS.length, 24);
const diamond = (x, y) => Math.abs(x + 0.5 - 16) / 16 + Math.abs(y + 0.5 - 8) / 8;
FLOORS.forEach((name, n) => {
  const color =
    { moss: 0x6f9a66, rubble: 0x7f7688, draft: 0x6f8fa8, root: 0x565068 }[name] ?? 0x8b83a0;
  for (let x = 0; x < 32; x++) {
    const bottom = 7 + Math.ceil((16 - Math.abs(x + 0.5 - 16)) / 2);
    for (let y = 8; y < bottom + 9 && y < 24; y++)
      if (y >= bottom || diamond(x, y) > 1)
        if (y >= 8 + Math.floor((16 - Math.abs(x + 0.5 - 16)) / 2))
          floors.dot(
            n * 32 + x,
            y,
            darker(0x6d6484, x < 16 ? 0.22 : 0.45 + (y % 4 === 0 ? 0.08 : 0)),
          );
    for (let y = 0; y < 16; y++) {
      const d = diamond(x, y);
      if (d > 1) continue;
      const grain = noise(x, y, 70 + n);
      let c =
        d > 0.9
          ? darker(color, 0.18)
          : grain > 0.94
            ? lighter(color, 0.2)
            : grain < 0.05
              ? darker(color, 0.14)
              : color;
      if (name === 'moss' && grain > 0.75) c = 0x8ab877;
      floors.dot(n * 32 + x, y, c);
    }
  }
  if (name === 'stone-2') floors.line(n * 32 + 10, 6, n * 32 + 19, 10, darker(color, 0.22));
  if (name === 'rubble')
    for (const [x, y, r] of [
      [11, 7, 3],
      [19, 5, 2.4],
      [20, 10, 3.2],
    ])
      floors.ball(n * 32 + x, y, r, r * 0.8, ROCK);
  if (name === 'draft')
    for (const [x, y, w] of [
      [9, 6, 9],
      [13, 9, 10],
      [11, 12, 6],
    ])
      floors.rect(n * 32 + x, y - 1, w, 1, 0xd5ecf0);
});
floors.save('scenes/throat/assets/floor.png');

const PILLARS = ['pillar', 'pillar-2', 'shard'];
const pillars = new Canvas(32 * PILLARS.length, 44);
PILLARS.forEach((name, n) => {
  const c = new Canvas(32, 44);
  if (name === 'shard')
    for (const [x, top, half] of [
      [10, 26, 3],
      [22, 24, 3],
      [16, 10, 5],
    ])
      for (let y = top; y < 40 - Math.abs(x - 16) / 3; y++) {
        const w = Math.min(half, (y - top) / 2 + 0.5);
        for (let i = -Math.ceil(w); i < w; i++)
          c.dot(x + i, y, i < 0 ? 0xa9efe9 : i > 1 ? 0x469fb3 : 0x6fd3d6);
      }
  else
    for (let y = name === 'pillar' ? 4 : 18; y < 41; y++) {
      const wide = 9 + Math.round(2 * noise(y >> 2, n, 80)) + (y > 34 ? 2 : 0);
      for (let i = -wide; i < wide; i++) {
        if (y > 38 - 0 && Math.abs(i) > wide - (y - 38) * 3) continue;
        const base = i < -wide * 0.35 ? 0xa59db6 : i > wide * 0.3 ? 0x5d5573 : 0x827a96;
        c.dot(16 + i, y, y % 8 === (i < 0 ? 2 : 4) ? darker(base, 0.25) : base);
      }
      if (y < (name === 'pillar' ? 8 : 22)) c.rect(16 - wide + 2, y, wide * 2 - 4, 1, 0xbfb6cd);
    }
  pillars.paste(c.outline(), n * 32, 0);
});
pillars.save('scenes/throat/assets/pillars.png');

// ---------------------------------------------------------------------------------------------
// Sounds and music.

const RATE = 22050;
function wav(seconds, sample) {
  const count = Math.floor(seconds * RATE);
  const data = Buffer.alloc(44 + count * 2);
  data.write('RIFF', 0);
  data.writeUInt32LE(36 + count * 2, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(RATE, 24);
  data.writeUInt32LE(RATE * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i++) {
    const value = Math.max(-1, Math.min(1, sample(i / RATE, i)));
    data.writeInt16LE(Math.round(value * 32000), 44 + i * 2);
  }
  return data;
}
const TAU = Math.PI * 2;
const note = (n) => 440 * 2 ** ((n - 69) / 12);
const pluck = (t, f) =>
  (Math.sin(TAU * f * t) + 0.35 * Math.sin(TAU * 2 * f * t) + 0.12 * Math.sin(TAU * 3 * f * t)) *
  Math.exp(-t * 4.5) *
  Math.min(1, t * 200);
const arpeggio = (notes, gap, seconds) =>
  wav(seconds, (t) =>
    notes.reduce((sum, n, i) => sum + (t > i * gap ? 0.3 * pluck(t - i * gap, note(n)) : 0), 0),
  );
write('assets/sfx/item.wav', arpeggio([72, 76, 79], 0.07, 0.6));
write('assets/sfx/quest.wav', arpeggio([67, 72, 76, 79, 84], 0.11, 1.3));
write('assets/sfx/level-up.wav', arpeggio([60, 64, 67, 72, 76, 79], 0.07, 1));
write(
  'assets/sfx/hit.wav',
  wav(
    0.18,
    (t, i) =>
      (noise(i >> 2, 1, 90) - 0.5) * 1.1 * Math.exp(-t * 24) +
      0.4 * Math.sin(TAU * 110 * t) * Math.exp(-t * 20),
  ),
);
let low = 0;
write(
  'assets/sfx/wind.wav',
  wav(2.6, (t, i) => {
    low += (noise(i, 2, 91) - 0.5 - low) * (0.03 + 0.05 * Math.sin((Math.PI * t) / 2.6));
    return low * 5 * Math.sin((Math.PI * t) / 2.6);
  }),
);

/** A song of eight bars that loops: a tune, an accompaniment and a bass, in beats. */
function song(name, { tempo, tune, chords, soft }) {
  const beat = 60 / tempo;
  const length = chords.length * 4 * beat;
  const notes = [];
  let at = 0;
  for (const [n, beats] of tune) {
    if (n) notes.push([at * beat, note(n), 0.26]);
    at += beats;
  }
  chords.forEach((chord, bar) => {
    notes.push([bar * 4 * beat, note(chord[0] - 12), 0.3]);
    notes.push([(bar * 4 + 2) * beat, note(chord[0] - 12), 0.2]);
    for (let i = 0; i < 8; i++)
      notes.push([(bar * 4 + i / 2) * beat, note(chord[[0, 1, 2, 1][i % 4]]), soft ? 0.07 : 0.11]);
  });
  const samples = new Float64Array(Math.floor(length * RATE));
  for (const [start, f, volume] of notes)
    for (let i = 0; i < RATE * 1.6; i++) {
      // The end of the last notes rings over the beginning: the loop has no seam.
      const j = (Math.floor(start * RATE) + i) % samples.length;
      samples[j] += volume * pluck((i / RATE) * (soft ? 0.6 : 1), f / (soft ? 0.6 : 1));
    }
  const temp = mkdtempSync(join(tmpdir(), 'blacklight-rpg-music-'));
  try {
    writeFileSync(
      join(temp, 'song.wav'),
      wav(length, (_, i) => samples[i] ?? 0),
    );
    mkdirSync(join(root, 'assets/music'), { recursive: true });
    for (const [file, ...codec] of [
      [`${name}.ogg`, '-c:a', 'libvorbis', '-q:a', '1'],
      [`${name}.m4a`, '-c:a', 'aac', '-b:a', '56k'],
    ])
      execFileSync('ffmpeg', [
        '-y',
        '-loglevel',
        'error',
        '-i',
        join(temp, 'song.wav'),
        '-fflags',
        '+bitexact',
        '-flags:a',
        '+bitexact',
        '-map_metadata',
        '-1',
        ...codec,
        join(root, 'assets/music', file),
      ]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
song('valley', {
  tempo: 92,
  chords: [
    [60, 64, 67],
    [57, 60, 64],
    [53, 57, 60],
    [55, 59, 62],
    [60, 64, 67],
    [52, 55, 59],
    [53, 57, 60],
    [55, 59, 62],
  ],
  tune: [
    [76, 1.5],
    [74, 0.5],
    [72, 1],
    [67, 1],
    [69, 1.5],
    [72, 0.5],
    [69, 2],
    [65, 1],
    [69, 1],
    [72, 1],
    [74, 1],
    [74, 3],
    [0, 1],
    [76, 1.5],
    [79, 0.5],
    [76, 1],
    [72, 1],
    [71, 1],
    [67, 1],
    [71, 2],
    [69, 1],
    [72, 1],
    [69, 1],
    [65, 1],
    [67, 3],
    [0, 1],
  ],
});
song('hollow', {
  tempo: 66,
  soft: true,
  chords: [
    [57, 60, 64],
    [57, 60, 65],
    [53, 57, 60],
    [52, 56, 59],
  ],
  tune: [
    [0, 2],
    [69, 2],
    [0, 1],
    [72, 3],
    [0, 2],
    [65, 1],
    [64, 1],
    [0, 1],
    [68, 3],
  ],
});

// ---------------------------------------------------------------------------------------------
// Maps: one character per cell, then the houses, then what stands there.

const S = T * 2;
const point = (column, row) => ({ x: column * S + S / 2, y: row * S + S / 2 });
const cells = (column, row, columns = 1, rows = 1) => ({
  shape: 'rectangle',
  x: column * S,
  y: row * S,
  width: columns * S,
  height: rows * S,
});
const placed = (name, column, row) => ({
  ...cells(column, row),
  shape: 'tile',
  tile: id(name),
});
const LETTERS = {
  ',': 'path',
  '~': 'water',
  '#': 'rock',
  '=': 'fence',
  o: 'stone',
  b: 'barrel',
  x: 'crate',
  f: 'flowers',
  v: 'flowers-2',
  _: 'cave',
  m: 'moss',
  r: 'rubble',
  C: 'mouth',
  E: 'exit',
};
const PLANTS = { T: 'tree', Y: 'tree-2', P: 'pine', i: 'spike' };
const SOLID = [
  ...MASKS.flatMap((m) => [`water-${m}`, `rock-${m}`]),
  ...['a', 'b'].flatMap((k) =>
    ['roof-l', 'roof', 'roof-r', 'wall-l', 'wall', 'wall-r', 'door', 'eave'].map(
      (n) => `${k}-${n}`,
    ),
  ),
  ...['fence', 'fence-post', 'barrel', 'crate', 'stone', 'rubble', 'face', 'face-2'],
].map(id);

const terrain = (name, color, prefix) => ({
  name,
  color,
  mode: 'edge',
  tiles: MASKS.map((mask) => ({ tile: id(`${prefix}-${mask}`), mask })),
});

function map(scene, title, rows, { houses = [], objects, cave }) {
  const columns = rows[0].length;
  rows.forEach((row, r) => {
    if (row.length !== columns)
      throw new Error(`${scene}: row ${r} has ${row.length} cells, not ${columns}`);
  });
  const at = (c, r) =>
    rows[Math.max(0, Math.min(rows.length - 1, r))][Math.max(0, Math.min(columns - 1, c))];
  const maskOf = (c, r, same) =>
    SIDES.reduce((m, [bit, dx, dy]) => m | (same(at(c + dx, r + dy)) ? bit : 0), 0);
  const ground = [];
  const above = [];
  const plants = [];
  rows.forEach((row, r) =>
    [...row].forEach((letter, c) => {
      const kind = LETTERS[letter];
      const n = noise(c, r, 100);
      const soil = cave
        ? n > 0.85
          ? 'cave-3'
          : n > 0.7
            ? 'cave-2'
            : 'cave'
        : n > 0.9
          ? 'tuft'
          : n > 0.45
            ? 'grass-2'
            : 'grass';
      let name = soil;
      if (kind === 'path') name = `path-${maskOf(c, r, (l) => l === ',' || l === 'C')}`;
      else if (kind === 'water') name = `water-${maskOf(c, r, (l) => l === '~')}`;
      else if (kind === 'rock')
        // Rock over open ground shows its side.
        name =
          '#C'.includes(at(c, r + 1)) || r === rows.length - 1 || (cave && at(c, r + 1) === 'E')
            ? `rock-${maskOf(c, r, (l) => l === '#' || l === 'C')}`
            : noise(c, r, 101) > 0.5
              ? 'face'
              : 'face-2';
      else if (kind && !['barrel', 'crate'].includes(kind)) name = kind;
      ground.push(id(name));
      above.push(['barrel', 'crate'].includes(kind) ? id(kind) : 0);
      plants.push(PLANTS[letter] ? 1000 + TALL[PLANTS[letter]] : 0);
    }),
  );
  for (const [kind, column, row, chimney = 2] of houses)
    for (const [dy, names] of [
      ['roof-l', 'roof', 'roof', 'roof-r'],
      ['roof-l', 'roof', 'roof', 'roof-r'],
      ['wall-l', 'door', 'wall', 'wall-r'],
    ].entries())
      names.forEach((name, dx) => {
        const picked = dy === 0 && dx === chimney ? 'eave' : name;
        ground[(row + dy) * columns + column + dx] = id(`${kind}-${picked}`);
      });
  const firstTree = NAMES.length * 16 + 1;
  json(`scenes/${scene}/${scene}.tilemap.json`, {
    $schema: '../../node_modules/@blacklight/core/schema/tilemap.schema.json',
    projection: 'orthogonal',
    columns,
    rows: rows.length,
    cellWidth: S,
    cellHeight: S,
    properties: { title },
    tilesets: [
      {
        name: 'ground',
        image: '@assets/tiles.png',
        firstTile: 1,
        tileWidth: S,
        tileHeight: S,
        solid: SOLID,
        animated: Object.fromEntries(
          MASKS.map((m) => [
            id(`water-${m}`),
            { frames: [id(`water-${m}`), id(`water2-${m}`)], fps: 1.5 },
          ]),
        ),
        terrains: [
          terrain('path', '#dcbb82', 'path'),
          terrain('water', '#4b90b2', 'water'),
          terrain('rock', '#3b3549', 'rock'),
        ],
      },
      {
        name: 'trees',
        image: '@assets/trees.png',
        firstTile: firstTree,
        tileWidth: 48,
        tileHeight: 64,
        offsetX: -8,
        solid: [1, 2, 3, 4],
      },
    ],
    layers: [
      { type: 'tiles', name: 'ground', tiles: ground },
      ...(above.some(Boolean)
        ? [{ type: 'tiles', name: 'things', layer: 'ground', tiles: above }]
        : []),
      {
        type: 'tiles',
        name: 'trees',
        layer: 'actors',
        tiles: plants.map((n) => (n ? firstTree + n - 1001 : 0)),
      },
      {
        type: 'objects',
        name: 'events',
        layer: 'actors',
        objects: objects.map((o, i) => ({ id: i + 1, ...o })),
      },
    ],
  });
}
const named = (type, name, shape, properties = {}) => ({ type, name, ...shape, properties });
const person = (name, column, row, properties) =>
  named('Npc', name, point(column, row), {
    object: name[0].toUpperCase() + name.slice(1),
    speaker: name,
    ...properties,
  });

map(
  'thistledown',
  'maps.thistledown',
  [
    'TTYTTTPTTTTYTTTTPTTTTYTTTT',
    'TP..........T.........PTYT',
    'T.........f...........v..T',
    'T..............v.........T',
    'T........v...............Y',
    'T...,............,....f..T',
    'Y.f.,............,.......T',
    'T...,,,,,,,,,,,,,,,,.....T',
    'T......f.......v...,.....P',
    'T..................,.....T',
    'T.~~...............,,,,,,,',
    'T~~~~...f..........,.....T',
    'Y~~~~~..........v..,..f..T',
    'T~~~~~.....,,,,,,,,,.....T',
    'T.~~~~.f.................T',
    'T..~~....===========..v..Y',
    'T.f......................T',
    'T....f.......v....f......T',
    'P..T.....f..........P....T',
    'TTTT..P........T...TTTY..T',
    'TTYTTTTTTTTPTTTTTTTTTTTTTT',
    'TTTTTTPTTTTTTTYTTTTTTPTTTT',
    'TTTTTTTTTTTTTTTTTTTTTTTTTT',
    'TPTTTYTTTTPTTTTTTTTTTTYTTT',
  ],
  {
    houses: [
      ['a', 3, 2],
      ['a', 10, 10, 1],
    ],
    objects: [
      named('Spawn', 'start', point(4, 5), { facing: 'down' }),
      named('Spawn', 'east', point(23, 10), { facing: 'left' }),
      named('Event', 'intro', point(4, 5), { script: 'intro', trigger: 'auto', once: true }),
      named('Door', 'road', cells(25, 10), { to: 'cairnmouth', spawn: 'west' }),
      named('Sign', 'sign-home', cells(4, 4), { text: 'signs.home' }),
      named('Sign', 'sign-shop', cells(11, 12), { text: 'signs.shop' }),
      named('Sign', 'sign-road', placed('sign', 20, 9), { text: 'signs.road' }),
      named('Mill', 'mill', point(17, 4)),
      person('haskel', 15, 6, { script: 'haskel' }),
      person('jory', 13, 13, {
        text: 'jory.hello',
        shop: 'stall',
        facing: 'down',
      }),
      person('pim', 8, 16, { script: 'pim', movement: 'wander', area: 'meadow', speed: 3 }),
      person('abel', 21, 12, {
        script: 'abel',
        movement: 'route',
        route: 'watch',
        loop: 'back-and-forth',
        pause: 1500,
      }),
      named('Area', 'meadow', cells(7, 16, 8, 2)),
      {
        type: 'Route',
        name: 'watch',
        shape: 'polyline',
        ...point(21, 12),
        points: [
          [0, 0],
          [0, 4 * S],
          [2 * S, 4 * S],
        ],
      },
      named('Chest', 'chest', placed('chest', 22, 3), {
        item: 'tonic',
        count: 2,
        openTile: id('open'),
      }),
    ],
  },
);

map(
  'cairnmouth',
  'maps.cairnmouth',
  [
    '########################',
    '########################',
    '########################',
    '############C###########',
    'T...........,......o...P',
    'P...........,..........T',
    'P......o....,..........P',
    'T...........,..........P',
    'T...........,.......o..T',
    'P...,.......,.......,..P',
    'T...,,,,,,,,,,,,,,,,,..T',
    'P.......,......xb......P',
    ',,,,,,,,,.........v....T',
    'T..f............o......P',
    'P......v.....P.........T',
    'T.o...............f....P',
    'P.....~~~~.............T',
    'T...f~~~~~~..v....o....P',
    'P.....~~~~~............T',
    'T.......~~....T....P...T',
    'PT..P............P...T.P',
    'PTPPTPPTPPTTPPTPPTPPTPPT',
    'TPPTPPTPTPPTPTPPTPPTPTPP',
    'PPTPPTPPTPPTPPTPTPPTPPTP',
  ],
  {
    houses: [
      ['b', 3, 6],
      ['b', 18, 6, 1],
    ],
    objects: [
      named('Spawn', 'west', point(2, 12), { facing: 'right' }),
      named('Spawn', 'cave', point(12, 4), { facing: 'down' }),
      named('Door', 'road', cells(0, 12), { to: 'thistledown', spawn: 'east' }),
      // One of the two is there: the dark cave, then the way in.
      named('Sign', 'dark', cells(12, 3), { text: 'signs.dark', unless: 'osk-joined' }),
      named('Door', 'hollow', cells(12, 3), { to: 'hollow', spawn: 'entrance', if: 'osk-joined' }),
      named('Sign', 'sign', placed('sign', 10, 5), { text: 'signs.hollow' }),
      named('Sign', 'door-herbs', cells(4, 8), { text: 'signs.herbs' }),
      named('Sign', 'door-quarry', cells(19, 8), { text: 'signs.quarry' }),
      named('SavePoint', 'lamp', point(10, 8), { object: 'Lamp', heal: true }),
      person('osk', 14, 6, { script: 'osk', unless: 'osk-joined' }),
      person('sela', 6, 9, { text: 'sela.hello', shop: 'herbs' }),
      person('berrin', 17, 9, { script: 'berrin' }),
      named('Chest', 'chest', placed('chest', 21, 5), { item: 'feather', openTile: id('open') }),
    ],
  },
);

map(
  'hollow',
  'maps.hollow',
  [
    '######################',
    '##########__##########',
    '##########__##########',
    '####_____________#####',
    '####______m______#####',
    '####_m################',
    '####__################',
    '##______##############',
    '##____m_######____####',
    '##_m____######_m__####',
    '####_#########____####',
    '####_###########_#####',
    '####_###########_#####',
    '####_______m______####',
    '####___r__________####',
    '##########__##########',
    '##########__##########',
    '########______########',
    '########_m____########',
    '##########E###########',
    '######################',
    '######################',
    '######################',
    '######################',
  ],
  {
    cave: true,
    objects: [
      named('Spawn', 'entrance', point(10, 18), { facing: 'up' }),
      named('Spawn', 'throat', point(10, 3), { facing: 'down' }),
      named('Door', 'way-out', cells(10, 19), { to: 'cairnmouth', spawn: 'cave' }),
      named('Event', 'pack', point(4, 11), {
        script: 'pack',
        trigger: 'touch',
        object: 'Dustling',
        unless: 'pack-beaten',
      }),
      person('nim', 6, 8, { script: 'nim', unless: 'nim-joined' }),
      named('Chest', 'chest', placed('chest', 16, 8), { item: 'river-ring', openTile: id('open') }),
      named('SavePoint', 'lamp', point(7, 3), { object: 'Lamp', heal: true }),
      named('Event', 'throat', cells(10, 1, 2, 1), {
        script: 'throat',
        trigger: 'touch',
        unless: 'wind-back',
      }),
      named('Sign', 'draft', cells(10, 1, 2, 1), { text: 'signs.throat', if: 'wind-back' }),
      ...[
        [8, 17],
        [17, 14],
        [14, 10],
        [2, 7],
        [16, 4],
        [5, 14],
      ].map(([c, r], i) => named('Crystal', `crystal-${i + 1}`, point(c, r))),
    ],
  },
);

// The board of the second battle. Digits are raised cells.
const BOARD = [
  'ssmsssdss',
  'sRsss#sss',
  'ss1111sms',
  'ds1ss1ssr',
  'sssss1sss',
  's#rsssssd',
  'ssssmss#s',
  'smssssdss',
];
const FLOOR = {
  s: 'stone',
  m: 'moss',
  r: 'rubble',
  d: 'draft',
  R: 'root',
  '#': 'root',
  1: 'stone',
};
const CELL = { width: 64, height: 32 };
const isoPoint = (column, row) => ({
  x: (column - row + BOARD.length) * (CELL.width / 2),
  y: (column + row + 1) * (CELL.height / 2),
});
const flat = BOARD.flatMap((row) => [...row]);
json('scenes/throat/throat.tilemap.json', {
  $schema: '../../node_modules/@blacklight/core/schema/tilemap.schema.json',
  projection: 'isometric',
  columns: BOARD[0].length,
  rows: BOARD.length,
  cellWidth: CELL.width,
  cellHeight: CELL.height,
  properties: { title: 'maps.throat' },
  tilesets: [
    {
      name: 'floor',
      image: 'floor',
      firstTile: 1,
      tileWidth: 64,
      tileHeight: 48,
      // The side of the floor hangs under its cell.
      offsetY: 16,
    },
    {
      name: 'pillars',
      image: 'pillars',
      firstTile: 11,
      tileWidth: 64,
      tileHeight: 88,
      solid: [1, 2, 3],
    },
  ],
  heights: flat.map((c) => (c === '1' ? 16 : 0)),
  layers: [
    {
      type: 'tiles',
      name: 'ground',
      sort: false,
      tiles: flat.map(
        (c, i) => FLOORS.indexOf(c === 's' && noise(i, 0, 110) > 0.7 ? 'stone-2' : FLOOR[c]) + 1,
      ),
    },
    {
      type: 'tiles',
      name: 'pillars',
      layer: 'actors',
      tiles: flat.map((c, i) => (c === 'R' ? 13 : c === '#' ? 11 + (i % 2) : 0)),
    },
    {
      type: 'objects',
      name: 'units',
      layer: 'actors',
      objects: [
        ['Ally', [2, 7]],
        ['Ally', [0, 6]],
        ['Ally', [3, 6]],
        ['Foe', [6, 1], 'hush'],
        ['Foe', [4, 2], 'dustling'],
        ['Foe', [7, 4], 'dustling'],
        ['Foe', [3, 2], 'pebbleback'],
      ].map(([type, [column, row], enemy], i) => ({
        id: i + 1,
        type,
        ...isoPoint(column, row),
        ...(enemy && { properties: { enemy } }),
      })),
    },
  ],
});

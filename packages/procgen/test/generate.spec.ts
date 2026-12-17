// GEN-01…GEN-04: the same seed gives the same level, every room can be reached, keys come before
// their locks, and the map is one the engine shows.
import { describe, expect, it } from 'vitest';
import { checkLevel, generateLevel, type GeneratedLevel, type LevelRecipe } from '../src';
import vault from '../../../docs/examples/concepts/procedural-levels/vault.procgen.json';
import { CAVE, picture, reach, room, ROOMS, TILES } from './helpers';

const SEEDS = 40;
const each = (recipe: LevelRecipe, test: (level: GeneratedLevel) => void, templates?: object) => {
  for (let seed = 0; seed < SEEDS; seed++) {
    const level = generateLevel(recipe, { seed, templates: templates as Record<string, unknown> });
    try {
      test(level);
    } catch (error) {
      throw new Error(`seed ${seed}: ${(error as Error).message}\n${picture(level)}`, {
        cause: error,
      });
    }
  }
};

/** FNV-1a of a level, to compare machines. */
function hash(value: unknown): string {
  let h = 0x811c9dc5;
  for (const c of JSON.stringify(value)) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
  return (h >>> 0).toString(16);
}

const HALLS = {
  './rooms/start.tilemap.json': room(
    ['#####', '#...#', '#.s.+', '#...#', '#####'],
    { s: { type: 'spot', name: 'start' } },
    { properties: { role: 'start' } },
  ),
  './rooms/cross.tilemap.json': room(['###+###', '#.....#', '+.....+', '#.....#', '###+###']),
  './rooms/hall.tilemap.json': room(['#######', '+..c..+', '#######'], {
    c: { type: 'Candle', properties: { color: 'gold' } },
  }),
  './rooms/shaft.tilemap.json': room(['#+#', '#.#', '#.#', '#.#', '#+#']),
  './rooms/end.tilemap.json': room(
    ['#####', '+...#', '#...#', '#####'],
    {},
    { properties: { role: 'exit' } },
  ),
};
const JOINED: LevelRecipe = { generator: 'joined', rooms: [8, 12], locks: 1, loops: 1 };

describe.each([
  ['rooms', ROOMS, undefined],
  ['wide corridors', { ...ROOMS, rows: 50, corridor: 3, roomWidth: [6, 10] }, undefined],
  ['cave', CAVE, undefined],
  ['joined', JOINED, HALLS],
] as const)('%s', (_name, recipe, templates) => {
  const given = recipe as LevelRecipe;

  it('reaches every room, and no locked one without its key', () => {
    each(
      given,
      (level) => {
        expect(checkLevel(level)).toEqual([]);
        const walked = reach(level, []);
        // No floor is cut off: what is drawn can be walked to.
        const floor = level.cells.filter((cell) => cell !== 0).length;
        expect(walked.size).toBe(floor);
        expect(level.keys.map((k) => k.lock)).toEqual(level.keys.map((_, i) => i + 1));
        for (const { lock, cell } of level.keys) {
          const before = level.keys.filter((k) => k.lock >= lock).map((k) => k.lock);
          const open = reach(level, before);
          expect(open.has(cell.row * level.columns + cell.column)).toBe(true);
          // And the lock does close something.
          const behind = level.rooms.filter((r) => r.locks === lock);
          expect(behind.length).toBeGreaterThan(0);
          const all = reach(level, [lock]);
          for (const r of behind)
            expect(all.has(r.center.row * level.columns + r.center.column)).toBe(false);
        }
        // The exit is never open from the beginning.
        expect(level.rooms.find((r) => r.role === 'exit')!.locks).toBeGreaterThan(0);
      },
      templates,
    );
  });

  it('gives the same level for a seed, another one for another', () => {
    const make = (seed: string | number) =>
      generateLevel(given, { seed, templates: templates as Record<string, unknown> | undefined });
    expect(make('moss')).toEqual(make('moss'));
    expect(make(7)).toEqual(make('7') && { ...make('7'), seed: 7 });
    expect(new Set([1, 2, 3, 4, 5].map((seed) => hash(make(seed).cells))).size).toBe(5);
    expect(hash(make('every machine').map)).toMatchSnapshot();
  });
});

describe('tiles and objects', () => {
  it('draws a floor and walls that block', () => {
    const { map, cells } = generateLevel(ROOMS, { seed: 1 });
    const [floor, walls] = map.layers;
    expect(walls).toMatchObject({ type: 'tiles', name: 'walls', solid: true });
    cells.forEach((cell, i) => expect(walls!.tiles![i]).toBe(cell ? 0 : 5));
    expect(new Set(floor!.tiles)).toEqual(new Set([1, 2]));
    const thin = generateLevel(
      { ...ROOMS, tiles: { ...TILES, wallThickness: 1, wallHeight: 12, projection: 'isometric' } },
      { seed: 1 },
    );
    expect(thin.cells).toEqual(cells);
    expect(thin.map.projection).toBe('isometric');
    const drawn = thin.map.layers[1]!.tiles!;
    expect(drawn.filter((t) => t === 5).length).toBeLessThan(cells.filter((c) => !c).length);
    drawn.forEach((tile, i) => expect(thin.map.heights![i]).toBe(tile ? 12 : 0));
  });

  it('paints terrains with their borders', () => {
    const terrain = {
      name: 'rock',
      mode: 'edge',
      tiles: Array.from({ length: 16 }, (_, i) => ({
        tile: i + 10,
        mask: (i & 1) | ((i & 2) << 1) | ((i & 4) << 2) | ((i & 8) << 3),
      })),
    };
    const tiles = {
      tilesets: [
        TILES.tilesets[0]!,
        { image: 'rock', tileWidth: 16, tileHeight: 16, firstTile: 101, terrains: [terrain] },
      ],
      floor: 1,
      wall: 'rock',
    };
    const { map, cells, columns } = generateLevel({ ...ROOMS, tiles }, { seed: 2 });
    const walls = map.layers[1]!.tiles!;
    const inside = cells.findIndex((c, i) => !c && !cells[i + 1] && i % columns > 2 && i > columns);
    expect(walls[inside]).toBeGreaterThan(109);
    // Open on the right: no tile with the right side set.
    const left = cells.findIndex((c, i) => !c && cells[i + 1]);
    expect((walls[left]! - 110) & 2).toBe(0);
    expect(() =>
      generateLevel({ ...ROOMS, tiles: { ...tiles, floor: 'moss' } }, { seed: 2 }),
    ).toThrow(/names the terrain "moss".*Terrains: "rock"/);
  });

  it('places what the recipe asks for, on free cells', () => {
    const recipe: LevelRecipe = {
      ...ROOMS,
      objects: [
        { type: 'Hero', at: 'start', name: 'hero' },
        { type: 'Stairs', at: 'exit' },
        { type: 'Key', at: 'key' },
        { type: 'Gate', at: 'lock', properties: { color: 'red' } },
        { type: 'Arch', at: 'door' },
        { type: 'Slime', at: 'rooms', count: [1, 3], from: 2 },
        { type: 'Chest', at: 'dead-ends' },
        { type: 'Torch', at: 'corridors', count: 5 },
      ],
    };
    each(recipe, ({ map, rooms, doors, columns, cells }) => {
      const { objects } = map.layers.find((l) => l.name === 'objects')!;
      const of = (type: string) => objects!.filter((o) => o.type === type);
      expect(of('Hero')).toMatchObject([{ name: 'hero', shape: 'point' }]);
      expect(of('Key').map((o) => o.properties)).toEqual([{ lock: 1 }, { lock: 2 }]);
      expect(
        of('Gate')
          .map((o) => o.properties!.lock)
          .sort(),
      ).toEqual([1, 2]);
      expect(of('Gate')[0]).toMatchObject({ shape: 'rectangle', width: 16, height: 16 });
      expect(of('Arch')).toHaveLength(doors.length - 2);
      expect(of('Torch')).toHaveLength(5);
      const far = rooms.filter((r) => r.role !== 'start' && r.distance >= 2).length;
      expect(of('Slime').length).toBeGreaterThanOrEqual(far);
      const spots = objects!
        .filter((o) => o.shape === 'point')
        .map((o) => Math.floor(o.y / 16) * columns + Math.floor(o.x / 16));
      expect(new Set(spots).size).toBe(spots.length);
      expect(spots.every((cell) => cells[cell] !== 0)).toBe(true);
      expect(new Set(objects!.map((o) => o.id)).size).toBe(objects!.length);
    });
    // Objects and tiles do not move the walls.
    const bare = generateLevel(ROOMS, { seed: 9 });
    const full = generateLevel({ ...recipe, tiles: { ...TILES, floor: 3 } }, { seed: 9 });
    expect(full.cells).toEqual(bare.cells);
  });
});

describe('joined rooms', () => {
  const make = (recipe: Partial<LevelRecipe> = {}, templates: Record<string, unknown> = HALLS) =>
    generateLevel({ ...JOINED, ...recipe }, { seed: 4, templates });

  it('starts and ends with the rooms made for it, and closes what leads nowhere', () => {
    each(
      JOINED,
      (level) => {
        expect(level.rooms[0]).toMatchObject({
          role: 'start',
          template: './rooms/start.tilemap.json',
        });
        expect(level.rooms.filter((r) => r.role === 'exit').map((r) => r.template)).toEqual([
          './rooms/end.tilemap.json',
        ]);
        // The start is on its spot, and the edge of the level is closed.
        const { columns, rows, cells, start, rooms } = level;
        expect([start.column - rooms[0]!.column, start.row - rooms[0]!.row]).toEqual([2, 2]);
        cells.forEach((cell, i) => {
          const edge =
            i % columns === 0 ||
            (i + 1) % columns === 0 ||
            i < columns ||
            i >= (rows - 1) * columns;
          if (edge) expect(cell).toBe(0);
        });
        const { layers } = level.map;
        const tiles = layers.find((l) => l.name === 'ground')!.tiles!;
        tiles.forEach((tile, i) => expect(tile === 1).toBe(cells[i] !== 0));
        const things = layers.find((l) => l.name === 'things')!.objects!;
        expect(things.every((o) => o.type === 'Candle')).toBe(true);
        for (const o of things)
          expect(cells[Math.floor(o.y / 16) * columns + Math.floor(o.x / 16)]).not.toBe(0);
      },
      HALLS,
    );
  });

  it('shares tilesets and renumbers the others', () => {
    const other = room(
      ['###', '+.+', '###'],
      {},
      {
        tilesets: [{ image: 'ice', tileWidth: 16, tileHeight: 16, solid: [5] }],
        properties: { weight: 5 },
      },
    );
    const { map } = make({ rooms: 8 }, { ...HALLS, './rooms/ice.tilemap.json': other });
    expect(map.tilesets.map((t) => t.image).sort()).toEqual(['dungeon', 'ice']);
    const [first, second] = map.tilesets;
    expect(second!.firstTile).toBe((first!.firstTile ?? 1) + 5);
    expect(new Set(map.layers[0]!.tiles)).toEqual(new Set([0, 1, 5, 6, 10]));
  });

  it('says what is wrong with a room', () => {
    const bad =
      (rows: string[], more = {}) =>
      () =>
        make({}, { ...HALLS, './rooms/bad.tilemap.json': room(rows, {}, more) });
    expect(bad(['###', '#.#', '###'])).toThrow(/"\.\/rooms\/bad\.tilemap\.json" has no opening/);
    expect(bad(['####', '#+.#', '####'])).toThrow(/not on the edge/);
    expect(bad(['#####', '+.#.+', '#####'])).toThrow(/nobody can walk from/);
    expect(bad(['...', '+..', '...'])).toThrow(/no wall beside it/);
    expect(bad(['###', '+.+', '###'], { cellHeight: 18 })).toThrow(/cells of the same size/);
    expect(() => make({}, {})).toThrow(/needs its rooms/);
    expect(() =>
      make(
        { rooms: 12, locks: 0 },
        { a: room(['###', '+.#', '###']), b: room(['###', '#.+', '###']) },
      ),
    ).toThrow(/Give the rooms more openings/);
  });
});

describe('recipes that cannot work', () => {
  it.each([
    [{ generator: 'maze' }, /no level generator "maze"/],
    [{ columns: 4 }, /`columns` is 4: use a whole number from 12/],
    [{ rooms: [9, 3] }, /put the least first/],
    [{ locks: -1 }, /`locks` is -1/],
    [{ corridor: 3, roomWidth: 2 }, /`roomWidth` is smaller than `corridor`/],
    [{ tiles: undefined }, /has no `tiles`/],
    [{ tiles: { ...TILES, wall: [] } }, /`tiles\.wall` is empty/],
    [
      { tiles: { ...TILES, tilesets: [{ ...TILES.tilesets[0]!, solid: [4] }] } },
      /wall tile 5 does not block/,
    ],
    [{ objects: [{ type: 'Slime', at: 'room' }] }, /placed at "room": use "start"/],
    [{ columns: 14, rows: 14, rooms: 9 }, /No level fits .*Make the map larger/],
  ] as [Partial<LevelRecipe>, RegExp][])('%j', (change, message) => {
    expect(() => generateLevel({ ...ROOMS, ...change }, { seed: 1 })).toThrow(message);
  });

  it('reports a level that was broken by hand', () => {
    const level = generateLevel(ROOMS, { seed: 1 });
    const { column, row } = level.keys[0]!.cell;
    for (const [dc, dr] of [
      [0, 1],
      [1, 0],
      [0, -1],
      [-1, 0],
    ] as const)
      level.cells[(row + dr) * level.columns + column + dc] = 0;
    expect(checkLevel(level)).toContain('The key of lock 1 cannot be reached.');
  });
});

// The preview of VS Code has the same test and the same value, with its own copy of the core's parts.
it('makes the level of the preview', () => {
  const level = generateLevel(vault as LevelRecipe, { seed: 'moss' });
  expect(hash(level.map)).toBe('1a8f185e');
});

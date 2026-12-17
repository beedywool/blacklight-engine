import type { TilemapFile } from '@blacklight/core';
import { Cells, type GeneratedLevel, type LevelRecipe } from '../src';

export const TILES = {
  tilesets: [{ image: 'dungeon', tileWidth: 16, tileHeight: 16 }],
  floor: [1, 2],
  wall: 5,
};

export const ROOMS: LevelRecipe = {
  generator: 'rooms',
  columns: 60,
  rows: 40,
  rooms: [6, 10],
  locks: 2,
  loops: 0.3,
  tiles: TILES,
};
export const CAVE: LevelRecipe = {
  generator: 'cave',
  columns: 56,
  rows: 40,
  locks: 2,
  tiles: TILES,
};

/** A map from a drawing: `#` wall, `.` floor, a space for nothing, a letter for an object. */
export function room(
  rows: string[],
  objects: Record<
    string,
    { type: string; name?: string; properties?: Record<string, string> }
  > = {},
  more: Partial<TilemapFile> = {},
): TilemapFile {
  const columns = rows[0]!.length;
  const cells = [...rows.join('')];
  let id = 0;
  return {
    columns,
    rows: rows.length,
    cellWidth: 16,
    cellHeight: 16,
    tilesets: [{ image: 'dungeon', tileWidth: 16, tileHeight: 16, solid: [5] }],
    layers: [
      {
        type: 'tiles',
        name: 'ground',
        tiles: cells.map((c) => (c === ' ' ? 0 : c === '#' ? 5 : 1)),
      },
      {
        type: 'objects',
        name: 'things',
        objects: cells.flatMap((c, i) => {
          const object = c === '+' ? { type: 'connector' } : objects[c];
          if (!object) return [];
          const x = (i % columns) * 16 + 8;
          const y = Math.floor(i / columns) * 16 + 8;
          return [{ id: ++id, ...object, x, y }];
        }),
      },
    ],
    ...more,
  };
}

/** The level as text, for a failing test. */
export const picture = (level: GeneratedLevel): string =>
  Array.from({ length: level.rows }, (_, row) =>
    level.cells
      .slice(row * level.columns, (row + 1) * level.columns)
      .map((cell, column) => {
        const here = (c: { column: number; row: number }) => c.column === column && c.row === row;
        if (here(level.start)) return 'S';
        if (here(level.exit)) return 'E';
        const key = level.keys.find((k) => here(k.cell));
        if (key) return String(key.lock);
        const door = level.doors.find((d) => d.cells.some(here));
        if (door) return door.lock ? 'ABCDEFGH'[door.lock - 1]! : '+';
        return cell === Cells.blocked ? '#' : cell === Cells.corridor ? ',' : '.';
      })
      .join(''),
  ).join('\n');

/** Cells walked to from the start with the doors of these locks shut. */
export function reach(level: GeneratedLevel, shut: number[]): Set<number> {
  const { columns, cells } = level;
  const closed = new Set(
    level.doors
      .filter((d) => d.lock !== undefined && shut.includes(d.lock))
      .flatMap((d) => d.cells.map((c) => c.row * columns + c.column)),
  );
  const seen = new Set<number>();
  const queue = [level.start.row * columns + level.start.column];
  for (const cell of queue) {
    if (seen.has(cell) || closed.has(cell) || !cells[cell]) continue;
    seen.add(cell);
    if (cell % columns) queue.push(cell - 1);
    if ((cell + 1) % columns) queue.push(cell + 1);
    queue.push(cell - columns, cell + columns);
  }
  return seen;
}

// Auto-tiling: which tile of a terrain goes in a cell, from its neighbors of the same terrain.
// The rules are those of the file (`tileset.terrains`); a painted map holds plain tile numbers.
import type { TileGrid } from './tile-grid';
import type { TerrainRule } from './tilemap';

type Terrain = TerrainRule;
type TerrainTile = TerrainRule['tiles'][number];
type Mode = TerrainRule['mode'];

/** The number of a tile without its flips, as `readTile` gives it. */
const tileOf = (value: number): number => value & 0x1fffffff;

/** Bits of a mask and the step to the neighbor, along the axes of the map. */
export const NEIGHBORS = [
  { bit: 1, column: 0, row: -1, name: 'top' },
  { bit: 2, column: 1, row: -1, name: 'top right' },
  { bit: 4, column: 1, row: 0, name: 'right' },
  { bit: 8, column: 1, row: 1, name: 'bottom right' },
  { bit: 16, column: 0, row: 1, name: 'bottom' },
  { bit: 32, column: -1, row: 1, name: 'bottom left' },
  { bit: 64, column: -1, row: 0, name: 'left' },
  { bit: 128, column: -1, row: -1, name: 'top left' },
] as const;

const EDGES = 1 | 4 | 16 | 64;
const CORNERS = 2 | 8 | 32 | 128;

/** A mask without the bits its mode does not look at. */
export function cleanMask(mask: number, mode: Mode): number {
  if (mode === 'edge') return mask & EDGES;
  if (mode === 'corner') return mask & CORNERS;
  let out = mask & EDGES;
  // A corner counts between two set edges only: 47 different masks are left out of 256.
  if ((mask & 5) === 5) out |= mask & 2;
  if ((mask & 20) === 20) out |= mask & 8;
  if ((mask & 80) === 80) out |= mask & 32;
  if ((mask & 65) === 65) out |= mask & 128;
  return out;
}

/** Every mask of a mode, from the lowest: 47 for a blob, 16 for edges and for corners. */
export function masksOf(mode: Mode): number[] {
  const out = new Set<number>();
  for (let mask = 0; mask < 256; mask++) out.add(cleanMask(mask, mode));
  return [...out].sort((a, b) => a - b);
}

/** Masks no tile of the terrain has: the cells that will get the closest tile instead. */
export function missingMasks(terrain: Terrain): number[] {
  const has = new Set(terrain.tiles.map((t) => cleanMask(t.mask, terrain.mode)));
  return masksOf(terrain.mode).filter((mask) => !has.has(mask));
}

/** Gives tiles, in order, the masks of a mode from the lowest to the highest. */
export function tilesInMaskOrder(mode: Mode, tiles: number[]): TerrainTile[] {
  return masksOf(mode)
    .slice(0, tiles.length)
    .map((mask, i) => ({ tile: tiles[i]!, mask }));
}

function bits(value: number): number {
  let count = 0;
  for (; value; value &= value - 1) count++;
  return count;
}

/** Between 0 and 1, always the same for a cell: painting again does not change the variants. */
function chance(index: number): number {
  let h = Math.imul(index + 1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 0x100000000;
}

/**
 * Paints cells with a terrain, or takes them out of it, and fits the cells around them.
 *
 * `blob` and `edge` terrains are made of cells: a cell belongs to the terrain or not, and the
 * outside of the map counts as more of it, so a lawn goes on past the edge. `corner` terrains
 * (Wang corner sets) are made of the points where four cells meet: painting a cell sets its four
 * points, and the cells around it become the transition.
 *
 * The tiles are plain numbers: nothing of the terrain is kept in the map. Variants are always the
 * same for a cell, on every machine.
 *
 * @example
 * ```ts
 * // A lava pool that grows, with its borders.
 * const { columns, rows } = layer.grid;
 * const tiles = Array.from({ length: columns * rows }, (_, i) =>
 *   layer.getTile(i % columns, Math.floor(i / columns)),
 * );
 * for (const [i, tile] of paintTerrain(layer.grid, tiles, lava, 1, [12, 13, 25, 26]))
 *   layer.setTile(i % columns, Math.floor(i / columns), tile);
 * ```
 *
 * @param tiles - Values of the layer before the stroke.
 * @param firstTile - Number of the tileset's first tile in the map.
 * @param cells - Indexes of the painted cells.
 * @param on - `false` erases.
 * @returns The new value of each cell that changes.
 */
export function paintTerrain(
  grid: TileGrid,
  tiles: ArrayLike<number>,
  terrain: Terrain,
  firstTile: number,
  cells: Iterable<number>,
  on = true,
): Map<number, number> {
  const { columns, rows } = grid;
  const { mode } = terrain;
  const out = new Map<number, number>();
  if (terrain.tiles.length === 0) return out;

  const byMask = new Map<number, TerrainTile[]>();
  const maskOf = new Map<number, number[]>();
  for (const tile of terrain.tiles) {
    const mask = cleanMask(tile.mask, mode);
    byMask.set(mask, [...(byMask.get(mask) ?? []), tile]);
    const value = tile.tile + firstTile - 1;
    maskOf.set(value, [...(maskOf.get(value) ?? []), mask]);
  }
  const closest = new Map<number, TerrainTile[]>();
  const fitting = (mask: number): TerrainTile[] => {
    let found = byMask.get(mask) ?? closest.get(mask);
    if (found) return found;
    let best = Infinity;
    for (const [other, list] of [...byMask].sort((a, b) => a[0] - b[0])) {
      const difference = mask ^ other;
      const distance = bits(difference & EDGES) * 3 + bits(difference & CORNERS);
      if (distance < best) [best, found] = [distance, list];
    }
    closest.set(mask, found!);
    return found!;
  };
  /** The tile for a mask; the one already there stays when it fits. */
  const choose = (mask: number, index: number): number => {
    const current = tileOf(tiles[index]!);
    if (maskOf.get(current)?.includes(mask)) return tiles[index]!;
    const list = fitting(mask);
    let at = chance(index) * list.reduce((sum, t) => sum + (t.weight ?? 1), 0);
    for (const tile of list) {
      at -= tile.weight ?? 1;
      if (at < 0) return tile.tile + firstTile - 1;
    }
    return list.at(-1)!.tile + firstTile - 1;
  };

  const put = (index: number, value: number) => {
    if (value !== tiles[index]) out.set(index, value);
  };
  // Cells as one number, with room around the map for the neighbors outside it.
  const straight = grid.projection !== 'staggered';
  const wide = columns + 8;
  const id = (column: number, row: number) => (row + 4) * wide + column + 4;
  const idStep = (cell: number, dc: number, dr: number): number => {
    if (straight) return cell + dr * wide + dc;
    const next = grid.step({ column: (cell % wide) - 4, row: Math.floor(cell / wide) - 4 }, dc, dr);
    return id(next.column, next.row);
  };
  const indexOf = (cell: number): number => {
    const column = (cell % wide) - 4;
    const row = Math.floor(cell / wide) - 4;
    return column >= 0 && row >= 0 && column < columns && row < rows ? row * columns + column : -1;
  };
  const painted = new Set<number>();
  for (const index of cells) painted.add(id(index % columns, Math.floor(index / columns)));
  const affected = new Set<number>();

  if (mode === 'corner') {
    // A point is named after the cell it is the top left corner of.
    const turned = new Set<number>();
    for (const cell of painted) {
      turned.add(cell);
      turned.add(idStep(cell, 1, 0));
      turned.add(idStep(cell, 1, 1));
      turned.add(idStep(cell, 0, 1));
      affected.add(cell);
      for (const n of NEIGHBORS) affected.add(idStep(cell, n.column, n.row));
    }
    const has = (cell: number, bit: number): boolean => {
      const index = indexOf(cell);
      return index >= 0 && !!maskOf.get(tileOf(tiles[index]!))?.some((mask) => mask & bit);
    };
    const known = new Map<number, boolean>();
    const isOn = (point: number): boolean => {
      if (turned.has(point)) return on;
      let value = known.get(point);
      if (value === undefined) {
        value =
          has(point, 128) ||
          has(idStep(point, -1, 0), 2) ||
          has(idStep(point, -1, -1), 8) ||
          has(idStep(point, 0, -1), 32);
        known.set(point, value);
      }
      return value;
    };
    for (const cell of affected) {
      const index = indexOf(cell);
      if (index < 0) continue;
      // Erasing next to a cell of something else leaves it alone.
      if (!on && !maskOf.has(tileOf(tiles[index]!))) continue;
      const mask =
        (isOn(cell) ? 128 : 0) |
        (isOn(idStep(cell, 1, 0)) ? 2 : 0) |
        (isOn(idStep(cell, 1, 1)) ? 8 : 0) |
        (isOn(idStep(cell, 0, 1)) ? 32 : 0);
      put(index, mask === 0 && !byMask.has(0) ? 0 : choose(mask, index));
    }
    return out;
  }

  const around = mode === 'edge' ? NEIGHBORS.filter((n) => n.bit & EDGES) : NEIGHBORS;
  const member = (cell: number): boolean => {
    if (painted.has(cell)) return on;
    const index = indexOf(cell);
    return index < 0 || maskOf.has(tileOf(tiles[index]!));
  };
  for (const cell of painted) {
    affected.add(cell);
    for (const n of around) affected.add(idStep(cell, n.column, n.row));
  }
  for (const cell of affected) {
    const index = indexOf(cell);
    if (index < 0 || !member(cell)) {
      if (index >= 0 && painted.has(cell)) put(index, 0);
      continue;
    }
    let mask = 0;
    for (const n of around) if (member(idStep(cell, n.column, n.row))) mask |= n.bit;
    put(index, choose(cleanMask(mask, mode), index));
  }
  return out;
}

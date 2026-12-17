import {
  TileGrid,
  paintTerrain,
  type Projection,
  type Random,
  type TilemapFile,
  type TilemapFileLayer,
  type TilemapFileTileset,
} from '@blacklight/core';
import { LOCKED, ROCK, type Plan } from './plan';
import type { LevelTiles, TileChoice } from './recipe';

const NUMBER = 0x1fffffff;

/** The tileset of a tile value, the tile's number in it and its flips. */
export function splitTile(
  tilesets: readonly TilemapFileTileset[],
  value: number,
): { tileset: TilemapFileTileset; local: number; flips: number } | undefined {
  const tile = value & NUMBER;
  if (tile === 0) return undefined;
  let found = tilesets[0]!;
  for (const tileset of tilesets) {
    const first = tileset.firstTile ?? 1;
    if (first <= tile && first >= (found.firstTile ?? 1)) found = tileset;
  }
  return { tileset: found, local: tile - (found.firstTile ?? 1) + 1, flips: value - tile };
}

/** Whether a tile of a layer is solid, as `TilemapLayer.isSolid` says it. */
export function blocks(
  tilesets: readonly TilemapFileTileset[],
  layer: TilemapFileLayer,
  value: number,
): boolean {
  const found = splitTile(tilesets, value);
  if (!found || found.tileset.jumpThru?.includes(found.local)) return false;
  return found.tileset.solid ? found.tileset.solid.includes(found.local) : !!layer.solid;
}

/** The map of a plan: a floor, and walls that block. */
export function drawPlan(random: Random, plan: Plan, tiles: LevelTiles): TilemapFile {
  const { columns, rows, area } = plan;
  const [first] = tiles.tilesets;
  if (!first) throw new Error('The recipe has no tileset: add one to `tiles.tilesets`.');
  const { cellWidth = first.tileWidth, cellHeight = first.tileHeight, wallThickness } = tiles;
  const projection = tiles.projection ?? 'orthogonal';
  if (projection !== 'orthogonal' && projection !== 'isometric')
    throw new Error(`Levels are "orthogonal" or "isometric", not "${projection}".`);
  const grid = new TileGrid({
    columns,
    rows,
    cellWidth,
    cellHeight,
    projection: projection as Projection,
  });

  const floor: number[] = [];
  const wall: number[] = [];
  area.forEach((value, cell) => {
    if (value !== ROCK) floor.push(cell);
    else if (wallThickness === undefined || near(plan, cell, wallThickness)) wall.push(cell);
  });
  checkWalls(tiles);
  // The floor goes on under the walls, whose tiles may not cover their cell.
  const ground = fill(random, grid, tiles, tiles.floor, [...floor, ...wall], 'floor');
  const walls = fill(random, grid, tiles, tiles.wall, wall, 'wall');
  const file: TilemapFile = {
    projection,
    columns,
    rows,
    cellWidth,
    cellHeight,
    tilesets: tiles.tilesets,
    layers: [
      { type: 'tiles', name: 'floor', tiles: ground },
      { type: 'tiles', name: 'walls', solid: true, tiles: walls },
    ],
  };
  if (tiles.wallHeight) {
    file.heights = new Array<number>(columns * rows).fill(0);
    for (const cell of wall) file.heights[cell] = tiles.wallHeight;
  }
  return file;
}

function near({ area, columns, rows }: Plan, cell: number, thickness: number): boolean {
  const column = cell % columns;
  const row = Math.floor(cell / columns);
  for (let r = Math.max(0, row - thickness); r <= Math.min(rows - 1, row + thickness); r++)
    for (
      let c = Math.max(0, column - thickness);
      c <= Math.min(columns - 1, column + thickness);
      c++
    )
      if (area[r * columns + c] !== ROCK) return true;
  return false;
}

function fill(
  random: Random,
  grid: TileGrid,
  tiles: LevelTiles,
  choice: TileChoice,
  cells: number[],
  name: string,
): number[] {
  const out = new Array<number>(grid.columns * grid.rows).fill(0);
  if (typeof choice === 'string') {
    const found = terrainOf(tiles, choice, name);
    const painted = paintTerrain(grid, out, found.terrain, found.first, cells);
    for (const [cell, tile] of painted) out[cell] = tile;
    return out;
  }
  const list = typeof choice === 'number' ? [choice] : choice;
  if (!Array.isArray(list) || list.length === 0)
    throw new Error(`\`tiles.${name}\` is empty: give a tile number, several, or a terrain name.`);
  for (const cell of cells) out[cell] = list.length === 1 ? list[0]! : random.pick(list);
  return out;
}

function terrainOf(tiles: LevelTiles, name: string, what: string) {
  for (const tileset of tiles.tilesets) {
    const terrain = tileset.terrains?.find((t) => t.name === name);
    if (terrain) return { terrain, first: tileset.firstTile ?? 1 };
  }
  const known = tiles.tilesets.flatMap((t) => t.terrains?.map((x) => `"${x.name}"`) ?? []);
  throw new Error(
    `\`tiles.${what}\` names the terrain "${name}", which no tileset has. ${known.length > 0 ? `Terrains: ${known.join(', ')}.` : 'No tileset of the recipe has terrains: draw them in the map editor.'}`,
  );
}

/** A wall that does not block would open every lock. */
function checkWalls(tiles: LevelTiles): void {
  const { wall } = tiles;
  const values =
    typeof wall === 'string'
      ? (() => {
          const { terrain, first } = terrainOf(tiles, wall, 'wall');
          return terrain.tiles.map((t) => t.tile + first - 1);
        })()
      : typeof wall === 'number'
        ? [wall]
        : wall;
  const layer = { type: 'tiles', name: 'walls', solid: true };
  const open = values.find((value) => !blocks(tiles.tilesets, layer, value));
  if (open !== undefined)
    throw new Error(
      `The wall tile ${open} does not block: its tileset lists its solid tiles, and this one is not among them. Add it to \`solid\`.`,
    );
}

/** Cells one can walk on when every door is open. */
export const isFloor = (value: number): boolean => value !== ROCK;
/** Cells one can walk on before any lock is opened. */
export const isOpen = (value: number): boolean => value !== ROCK && value !== LOCKED;

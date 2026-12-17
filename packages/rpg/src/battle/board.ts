// @blacklight-deterministic
import { findPath, findReachable, readTile, type Cell, type TilemapData } from '@blacklight/core';
import type { BoardDefinition, CellRange, RpgData, TerrainName } from '../model/index';

/** A cell that can be reached. */
export interface ReachedCell extends Cell {
  /** Movement spent to get there. */
  cost: number;
}

export function cellIndex(board: BoardDefinition, cell: Cell): number {
  return cell.row * board.columns + cell.column;
}

export function inside(board: BoardDefinition, cell: Cell): boolean {
  return (
    Number.isInteger(cell.column) &&
    Number.isInteger(cell.row) &&
    cell.column >= 0 &&
    cell.row >= 0 &&
    cell.column < board.columns &&
    cell.row < board.rows
  );
}

export function cellDistance(a: Cell, b: Cell): number {
  return Math.abs(a.column - b.column) + Math.abs(a.row - b.row);
}

export function inRange(from: Cell, to: Cell, range: CellRange): boolean {
  const distance = cellDistance(from, to);
  return distance >= (range.min ?? 1) && distance <= range.max;
}

/** Movement spent to enter a cell; `Infinity` when nobody can. */
export function enterCost(board: BoardDefinition, data: RpgData, index: number): number {
  const cost = data.terrains[board.terrain[index]!]?.cost ?? 1;
  return cost === 'blocked' ? Infinity : Math.max(1, Math.floor(cost));
}

/**
 * Cells reached from `start` within `budget`, cheapest first, with what each costs. `blocked`
 * receives cell indexes inside the board.
 */
export function reach(
  board: BoardDefinition,
  data: RpgData,
  start: Cell,
  budget: number,
  blocked: (index: number) => boolean = () => false,
): ReachedCell[] {
  return findReachable(start, budget, walls(board, data, blocked), options(board, data));
}

/** The cheapest way from `start` to `goal`, the start left out. */
export function route(
  board: BoardDefinition,
  data: RpgData,
  start: Cell,
  goal: Cell,
  blocked: (index: number) => boolean,
): Cell[] | undefined {
  return findPath(start, goal, walls(board, data, blocked), options(board, data));
}

function walls(board: BoardDefinition, data: RpgData, blocked: (index: number) => boolean) {
  return (column: number, row: number) => {
    const cell = { column, row };
    if (!inside(board, cell)) return true;
    const index = cellIndex(board, cell);
    return enterCost(board, data, index) === Infinity || blocked(index);
  };
}

function options(board: BoardDefinition, data: RpgData) {
  const { heights, maxStep = Infinity } = board;
  return {
    canStep: heights
      ? (from: Cell, to: Cell) =>
          Math.abs(heights[cellIndex(board, to)]! - heights[cellIndex(board, from)]!) <= maxStep
      : undefined,
    cost: (column: number, row: number) =>
      enterCost(board, data, cellIndex(board, { column, row })),
    // Every cell can be visited twice before a cheaper way is settled.
    maxNodes: board.columns * board.rows * 2,
  };
}

/**
 * Makes a board from a tile layer: each tile number stands for a terrain, so the map you draw is
 * the map you play on. Cells raised by more than half a cell are cliffs, as for `gridMovement`:
 * change `maxStep` in the result for units that climb.
 *
 * @param map - The layer (`.tilemap.json`, or `TilemapLayer.fromTiled`).
 * @param terrains - Terrain of each tile number; 0 is an empty cell.
 * @param fallback - Terrain of tiles not listed.
 *
 * @example
 * ```ts
 * import level from './ridge.tilemap.json';
 *
 * const board = boardFromTilemap(level, { 2: 'forest', 3: 'wall', 4: 'wall' }, 'plain');
 * ```
 */
export function boardFromTilemap(
  map: Pick<TilemapData, 'columns' | 'rows' | 'tiles' | 'heights'> & { cellHeight?: number },
  terrains: Readonly<Record<number, TerrainName>>,
  fallback: TerrainName,
): BoardDefinition {
  return {
    columns: map.columns,
    rows: map.rows,
    // The upper bits of a tile say how it is flipped.
    terrain: map.tiles.map((value) => terrains[readTile(value).tile] ?? fallback),
    ...(map.heights && {
      heights: [...map.heights],
      ...(map.cellHeight && { maxStep: map.cellHeight / 2 }),
    }),
  };
}

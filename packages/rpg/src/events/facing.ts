// @blacklight-deterministic
import {
  DMath,
  GridMovement,
  facingOf,
  type Cell,
  type Facing,
  type GameObject,
  type Point,
  type TileGrid,
} from '@blacklight/core';
import type { StepDirection } from './context';

/** Column and row of one step in each direction of the grid. */
export const STEPS: Record<StepDirection, readonly [number, number]> = {
  left: [-1, 0],
  right: [1, 0],
  up: [0, -1],
  down: [0, 1],
};

/** Facing of one grid step from a cell, as `GridMovement` names it on this projection. */
export function facingOfStep(grid: TileGrid, cell: Cell, direction: StepDirection): Facing {
  const [dx, dy] = STEPS[direction];
  const from = grid.center(cell.column, cell.row);
  const next = grid.step(cell, dx, dy);
  const to = grid.center(next.column, next.row);
  return facingOf(to.x - from.x, to.y - from.y);
}

/**
 * The way one walks from `from` that looks the most towards `to`: only directions characters have
 * animations for, so an NPC slightly off axis does not look diagonally.
 */
export function facingTowards(grid: TileGrid, cell: Cell, from: Point, to: Point): Facing {
  let best: StepDirection = 'down';
  let most = -Infinity;
  for (const direction of Object.keys(STEPS) as StepDirection[]) {
    const [dx, dy] = STEPS[direction];
    const a = grid.center(cell.column, cell.row);
    const next = grid.step(cell, dx, dy);
    const b = grid.center(next.column, next.row);
    const length = DMath.hypot(b.x - a.x, b.y - a.y) || 1;
    const along = ((b.x - a.x) * (to.x - from.x) + (b.y - a.y) * (to.y - from.y)) / length;
    if (along > most + 1e-6) {
      most = along;
      best = direction;
    }
  }
  return facingOfStep(grid, cell, best);
}

/** Facing of an object that has one, from its movement behavior. */
export function facingOfObject(object: GameObject): Facing | undefined {
  for (const behavior of object.behaviors) {
    const { facing } = behavior as { facing?: unknown };
    if (typeof facing === 'string') return facing as Facing;
  }
  return undefined;
}

/** Turns an object that has a facing; others stay as they are. */
export function setFacing(object: GameObject, facing: Facing): void {
  const grid = object.behavior(GridMovement);
  const other = object.behaviors.find(
    (b) => typeof (b as { facing?: unknown }).facing === 'string',
  ) as { facing: Facing } | undefined;
  if (grid) grid.facing = facing;
  else if (other) other.facing = facing;
}

/** Even-odd rule: the outline may be concave. */
export function insideOutline(
  points: readonly (readonly [number, number])[],
  x: number,
  y: number,
): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i]!;
    const [bx, by] = points[j]!;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

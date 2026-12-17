import { DMath } from '../dmath';
import type { GameObject } from '../objects/game-object';
import { TilemapLayer } from '../objects/tilemap';
import { findPath, type Cell } from '../pathfinding';
import type { ActionName } from '../register';
import { Behavior } from './behavior';
import { facingOf, type Facing } from './facing';

export { findPath, type Cell };

/** Options of {@link GridMovement} (`behaviors.gridMovement`): `cellSize` or `map`. */
export interface GridOptions {
  /** Cell size in px: one number for square cells. Not needed with `map`. */
  cellSize?:
    | number
    | {
        /** Width of a cell. */
        width: number;
        /** Height of a cell. */
        height: number;
      };
  /**
   * Moves on the cells of a tilemap, whatever its projection: `true` for the first
   * {@link TilemapLayer} of the scene, or the name or tag of one. Solid tiles of every layer,
   * solid objects, cliffs and the edges of the map block.
   */
  map?: boolean | string;
  /** With `map`: height in px one step can climb or go down. @defaultValue half a cell height */
  maxStep?: number;
  /** Cells per second. @defaultValue `6` */
  speed?: number;
  /** Allow diagonal steps for `moveTo`. */
  diagonal?: boolean;
  /** Actions that step in each direction; the defaults are the actions of the same name. */
  actions?: {
    /** @defaultValue `'left'` */
    left?: ActionName;
    /** @defaultValue `'right'` */
    right?: ActionName;
    /** @defaultValue `'up'` */
    up?: ActionName;
    /** @defaultValue `'down'` */
    down?: ActionName;
  };
  /** Read input; turn off for objects driven only by `moveTo`. @defaultValue `true` */
  controlled?: boolean;
}

/**
 * Moves cell by cell (puzzle games, tactics, roguelikes, RPGs). Cells blocked by solids are
 * skipped; `moveTo` finds a path with A*. With `map`, cells, heights and projection come from a
 * tilemap: on an isometric map `right` walks down-right along the columns.
 *
 * @example
 * ```ts
 * import { GridMovement, Sprite, behaviors } from '@blacklight/core';
 *
 * export class Hero extends Sprite {
 *   static behaviors = [behaviors.gridMovement({ cellSize: 32, speed: 8 })];
 *   walkTo(column: number, row: number) {
 *     this.behavior(GridMovement)?.moveTo(column, row);
 *   }
 * }
 * ```
 */
export class GridMovement extends Behavior<GridOptions> {
  readonly name = 'gridMovement';
  override readonly ownsMovement = true;
  /** Cells still to walk. */
  path: Cell[] = [];
  /** Last direction walked or tried, on screen: `'downright'` for `right` on an isometric map. */
  facing: Facing = 'down';
  private target: { x: number; y: number; elevation?: number } | undefined;
  /** With `map`: where the current step started. */
  private from: { x: number; y: number; elevation: number; diagonal: boolean } | undefined;

  private get size(): { width: number; height: number } {
    const { cellSize } = this.options;
    if (cellSize === undefined) {
      throw new Error(
        'gridMovement needs a grid: give it `cellSize: 32`, or `map: true` to use the cells of the tilemap of the scene.',
      );
    }
    return typeof cellSize === 'number' ? { width: cellSize, height: cellSize } : cellSize;
  }

  /** The tilemap moved on, with the `map` option. */
  get map(): TilemapLayer | undefined {
    const { map } = this.options;
    if (!map) return undefined;
    for (const object of this.object.scene.objects)
      if (object instanceof TilemapLayer && (map === true || object.is(map))) return object;
    throw new Error(
      map === true
        ? 'gridMovement({ map: true }) needs a TilemapLayer in the scene: spawn the map before the object moves.'
        : `gridMovement({ map: '${map}' }) found no TilemapLayer with that name or tag in the scene.`,
    );
  }

  /** Cell the object is in (or heading to). */
  get cell(): Cell {
    const at = this.target ?? this.object;
    const { map } = this;
    if (map) return map.cellAt(at.x, at.y);
    const { width, height } = this.size;
    return { column: Math.floor(at.x / width), row: Math.floor(at.y / height) };
  }

  /** `true` while walking to a cell or following a path. */
  get moving(): boolean {
    return this.target !== undefined || this.path.length > 0;
  }

  /** `true` when a solid occupies the cell; with `map`, also outside the map. */
  isBlocked(column: number, row: number): boolean {
    const here = this.object;
    const { map } = this;
    if (map) return this.isBlockedOn(map, column, row);
    const { width, height } = this.size;
    const dx = (column + 0.5) * width - here.x;
    const dy = (row + 0.5) * height - here.y;
    return here.scene.collisions.blockedAt(here, dx, dy);
  }

  private isBlockedOn(map: TilemapLayer, column: number, row: number): boolean {
    if (!map.grid.contains(column, row)) return true;
    const { object } = this;
    if (object.collision.blockedBySolids === false) return false;
    // The middle of the cell, not the object's hitbox: a tall sprite covers several cells of an
    // isometric map but stands on one.
    const t = map.sceneTransform();
    const points = map.grid
      .outline(column, row, 0.5)
      .map((p) => ({ x: t.x + p.x * t.scaleX, y: t.y + p.y * t.scaleY }));
    if (object.scene.collisions.occupied(object, { kind: 'polygon', points })) return true;
    // Someone solid who is walking there already has the cell.
    return object.scene.objects.some((other) => {
      if (other === object || !other.alive || !other.collision.solid) return false;
      const grid = other.behavior(GridMovement);
      if (!grid?.target || !grid.options.map) return false;
      const { cell } = grid;
      return cell.column === column && cell.row === row;
    });
  }

  /** Walks to a cell along the shortest free path. Returns `false` when unreachable. */
  moveTo(column: number, row: number): boolean {
    const { map } = this;
    const { diagonal, maxStep } = this.options;
    const path = map
      ? map.findPath(
          this.cell,
          { column, row },
          { diagonal, maxStep, blocked: (c, r) => this.isBlockedOn(map, c, r) },
        )
      : findPath(this.cell, { column, row }, (c, r) => this.isBlocked(c, r), { diagonal });
    if (!path) return false;
    this.path = path;
    return true;
  }

  /** Puts the object on a cell now, at its height, and forgets the path. */
  place(column: number, row: number): void {
    const { map, object } = this;
    this.path = [];
    this.target = this.from = undefined;
    if (map) {
      const { x, y, elevation } = map.cellToScene(column, row);
      object.elevation = elevation;
      object.teleport(x, y);
    } else {
      const { width, height } = this.size;
      object.teleport((column + 0.5) * width, (row + 0.5) * height);
    }
  }

  /** Turns towards a neighbor cell without moving. */
  private face(next: Cell): void {
    const { map } = this;
    const here = this.cell;
    if (map) {
      const a = map.grid.center(here.column, here.row);
      const b = map.grid.center(next.column, next.row);
      if (a.x !== b.x || a.y !== b.y) this.facing = facingOf(b.x - a.x, b.y - a.y);
    } else if (next.column !== here.column || next.row !== here.row) {
      this.facing = facingOf(next.column - here.column, next.row - here.row);
    }
  }

  override update(object: GameObject, dt: number): void {
    const { map } = this;
    if (!this.target) {
      let next = this.path.shift();
      if (!next && this.options.controlled !== false) {
        const a = this.options.actions ?? {};
        const input = object.input;
        const dx = input.held(a.left ?? 'left') ? -1 : input.held(a.right ?? 'right') ? 1 : 0;
        const dy =
          dx !== 0 ? 0 : input.held(a.up ?? 'up') ? -1 : input.held(a.down ?? 'down') ? 1 : 0;
        if (dx !== 0 || dy !== 0) {
          const c = this.cell;
          next = map ? map.grid.step(c, dx, dy) : { column: c.column + dx, row: c.row + dy };
        }
      }
      if (next) this.face(next);
      if (next && map) this.startOn(map, next);
      else if (next && !this.isBlocked(next.column, next.row)) {
        const { width, height } = this.size;
        this.target = { x: (next.column + 0.5) * width, y: (next.row + 0.5) * height };
      } else if (next) {
        this.path = [];
      }
    }
    if (!this.target) {
      object.velocity.set(0, 0);
      return;
    }
    const dx = this.target.x - object.x;
    const dy = this.target.y - object.y;
    const distance = DMath.hypot(dx, dy);
    const speed = (this.options.speed ?? 6) * this.stepLength(dx, dy);
    const step = speed * dt;
    const { from, target } = this;
    // On a map, rounding must not add a step of a millionth of a pixel at the end of a cell.
    if (distance <= step + (from ? 1e-6 : 0)) {
      object.x = target.x;
      object.y = target.y;
      if (target.elevation !== undefined) object.elevation = target.elevation;
      this.target = this.from = undefined;
    } else {
      object.x += (dx / distance) * step;
      object.y += (dy / distance) * step;
      if (from && target.elevation !== undefined) {
        const total = DMath.hypot(target.x - from.x, target.y - from.y);
        object.elevation =
          target.elevation + ((from.elevation - target.elevation) * (distance - step)) / total;
      }
    }
    object.velocity.set(
      distance > 0 ? (dx / distance) * speed : 0,
      distance > 0 ? (dy / distance) * speed : 0,
    );
  }

  private startOn(map: TilemapLayer, next: Cell): void {
    const { object } = this;
    if (
      this.isBlockedOn(map, next.column, next.row) ||
      !map.canStep(this.cell, next, this.options.maxStep)
    ) {
      this.path = [];
      return;
    }
    this.from = {
      x: object.x,
      y: object.y,
      elevation: object.elevation,
      diagonal: map.grid.distance(this.cell, next) > 1,
    };
    this.target = map.cellToScene(next.column, next.row);
  }

  /** Length in px of the step being walked, so every step along an axis takes the same time. */
  private stepLength(dx: number, dy: number): number {
    const { from, target } = this;
    if (from && target) {
      const length = DMath.hypot(target.x - from.x, target.y - from.y);
      return from.diagonal ? length / Math.SQRT2 : length;
    }
    const { width, height } = this.size;
    if (width === height) return width;
    return Math.abs(dx) >= Math.abs(dy) ? width : height;
  }
}

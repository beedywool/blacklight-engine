// @blacklight-deterministic
import {
  Behavior,
  DMath,
  GridMovement,
  hitTest,
  type Cell,
  type GameObject,
  type GridOptions,
  type MapObject,
} from '@blacklight/core';
import { STEPS, facingTowards, insideOutline } from '../events/facing';
import { maps } from '../events/registry';

/** Options of {@link Wander} (`rpgBehaviors.wander`). */
export interface WanderOptions {
  /** Cells it goes away from where it started, in each direction. @defaultValue `3` */
  radius?: number;
  /** Name of the `Area` of the map it stays in, instead of `radius`. */
  area?: string;
  /** Longest rest between two steps, in ms; each rest is drawn between a quarter of it and all. @defaultValue `1000` */
  pause?: number;
}

/** Options of {@link FollowRoute} (`rpgBehaviors.route`). */
export interface RouteOptions {
  /** Name of the `Route` of the map, or the cells to go through. */
  route: string | Cell[];
  /** At the end: start over, walk it back, or stay there. @defaultValue `'loop'` */
  loop?: 'loop' | 'back-and-forth' | 'once';
  /** Rest at each corner, in ms. @defaultValue `0` */
  pause?: number;
}

/** Options of {@link HeroMovement} (`rpgBehaviors.hero`). */
export interface HeroOptions extends GridOptions {
  /** Tapping or clicking a cell walks there, and tapping something uses it. @defaultValue `true` */
  tap?: boolean;
}

/**
 * Whether someone stays where it is: a script has the hero or walks this one, or it is not there.
 * It forgets its way then, and ends the step it is in.
 */
function held(object: GameObject, grid: GridMovement): boolean {
  const map = maps.get(object.scene);
  if (map?.directs(object)) return true;
  if (object.visible && !map?.busy) return false;
  grid.path = [];
  return true;
}

function gridOf(object: GameObject, who: string): GridMovement {
  const grid = object.behavior(GridMovement);
  if (!grid)
    throw new Error(
      `${who} moves with gridMovement: put behaviors.gridMovement({ map: true, controlled: false }) before it in \`static behaviors\`.`,
    );
  return grid;
}

/** `true` when the center of a cell is in an area of the map. */
function areaCovers(area: MapObject, x: number, y: number): boolean {
  const dx = x - area.x;
  const dy = y - area.y;
  if (area.points.length > 0)
    return insideOutline(
      area.points.map((p) => [p.x, p.y] as const),
      x,
      y,
    );
  if (Math.abs(dx) > area.width / 2 || Math.abs(dy) > area.height / 2) return false;
  if (area.shape !== 'ellipse') return true;
  return DMath.hypot((2 * dx) / area.width, (2 * dy) / area.height) <= 1;
}

/**
 * Walks around at random, one cell at a time, and rests in between. It draws from `scene.random`,
 * so a replay walks the same way. It stands still while a script holds the hero.
 *
 * @example
 * ```ts
 * import { Sprite, behaviors } from '@blacklight/core';
 * import { rpgBehaviors } from '@blacklight/rpg';
 *
 * export class Hen extends Sprite {
 *   static behaviors = [
 *     behaviors.gridMovement({ map: true, controlled: false, speed: 2 }),
 *     rpgBehaviors.wander({ radius: 2, pause: 1500 }),
 *   ];
 * }
 * ```
 */
export class Wander extends Behavior<WanderOptions> {
  readonly name = 'wander';
  /** Seconds left to rest. */
  rest = 0;
  /** Cell it wanders around. */
  home: Cell | null = null;

  private allows(cell: Cell): boolean {
    const { area, radius = 3 } = this.options;
    const map = area ? maps.get(this.object.scene)?.tilemap : undefined;
    const place = area ? map?.objects.find((o) => o.type === 'Area' && o.name === area) : undefined;
    if (map && place) {
      const { x, y } = map.ground.cellToScene(cell.column, cell.row);
      return areaCovers(place, x, y);
    }
    const home = this.home!;
    return Math.abs(cell.column - home.column) <= radius && Math.abs(cell.row - home.row) <= radius;
  }

  override update(object: GameObject, dt: number): void {
    const grid = gridOf(object, 'wander');
    this.home ??= grid.cell;
    if (held(object, grid) || grid.moving) return;
    this.rest -= dt;
    if (this.rest > 0) return;
    const pause = (this.options.pause ?? 1000) / 1000;
    this.rest = object.scene.random.float(pause / 4, pause);
    const here = grid.cell;
    const ways = Object.values(STEPS)
      .map(([dx, dy]) =>
        grid.map
          ? grid.map.grid.step(here, dx, dy)
          : { column: here.column + dx, row: here.row + dy },
      )
      .filter((cell) => this.allows(cell) && !grid.isBlocked(cell.column, cell.row));
    if (ways.length > 0) grid.path = [object.scene.random.pick(ways)];
  }
}

/**
 * Walks through the corners of a route, around what is in the way. When the way is closed it waits
 * and tries again. It stands still while a script holds the hero.
 *
 * @example
 * ```ts
 * import { Sprite, behaviors } from '@blacklight/core';
 * import { rpgBehaviors } from '@blacklight/rpg';
 *
 * export class Guard extends Sprite {
 *   static behaviors = [
 *     behaviors.gridMovement({ map: true, controlled: false, speed: 3 }),
 *     rpgBehaviors.route({ route: 'rounds', loop: 'back-and-forth', pause: 800 }),
 *   ];
 * }
 * ```
 */
export class FollowRoute extends Behavior<RouteOptions> {
  readonly name = 'followRoute';
  /** Corner it walks to. */
  corner = 0;
  /** `1` forwards, `-1` on the way back, `0` once it is over. */
  way = 1;
  /** Seconds left to rest. */
  rest = 0;

  /** Cells of the route. */
  get cells(): Cell[] {
    const { route } = this.options;
    if (typeof route !== 'string') return route;
    const map = maps.get(this.object.scene)?.tilemap;
    const line = map?.objects.find((o) => o.type === 'Route' && o.name === route);
    if (!map || !line)
      throw new Error(
        `followRoute found no Route named "${route}" in the map. Routes: ${
          map?.objects
            .filter((o) => o.type === 'Route')
            .map((o) => o.name)
            .join(', ') || 'none'
        }.`,
      );
    return line.points.map((p) => map.ground.cellAt(p.x, p.y));
  }

  override update(object: GameObject, dt: number): void {
    const grid = gridOf(object, 'followRoute');
    if (this.way === 0 || held(object, grid) || grid.moving) return;
    this.rest -= dt;
    if (this.rest > 0) return;
    const { cells } = this;
    const goal = cells[this.corner];
    if (!goal) return;
    const { column, row } = grid.cell;
    if (column !== goal.column || row !== goal.row) {
      // Someone is in the way: they may leave.
      if (!grid.moveTo(goal.column, goal.row)) this.rest = 0.4;
      return;
    }
    this.rest = (this.options.pause ?? 0) / 1000;
    const { loop = 'loop' } = this.options;
    let next = this.corner + this.way;
    if (next < 0 || next >= cells.length) {
      if (loop === 'once') {
        this.way = 0;
        return;
      }
      if (loop === 'loop') next = 0;
      else {
        this.way = -this.way as 1 | -1;
        next = this.corner + this.way;
      }
    }
    this.corner = Math.max(0, Math.min(cells.length - 1, next));
  }
}

/**
 * The hero's movement: `gridMovement` on the map, plus taps. Tapping a cell walks there; tapping
 * someone or something out of reach walks next to it and uses it. Arrows and the stick take over at
 * once.
 *
 * @example
 * ```ts
 * import { Sprite, behaviors } from '@blacklight/core';
 * import { rpgBehaviors } from '@blacklight/rpg';
 *
 * export class Hero extends Sprite {
 *   static behaviors = [rpgBehaviors.hero({ speed: 5 }), behaviors.interactor()];
 * }
 * ```
 */
export class HeroMovement extends GridMovement {
  /** Id of what it walks to, to use it on arrival. */
  goal: number | null = null;
  declare readonly options: HeroOptions;

  override update(object: GameObject, dt: number): void {
    const { input, scene, game } = object;
    const { actions = {}, tap = true } = this.options;
    const map = maps.get(scene);
    if (!map?.busy) {
      const steering = (['left', 'right', 'up', 'down'] as const).some((way) =>
        input.held(actions[way] ?? (way as never)),
      );
      if (steering) {
        this.path = [];
        this.goal = null;
      } else if (tap && this.map && scene.pointer.pressed && !game.input.blocked) this.tapped();
    }
    super.update(object, dt);
    if (this.goal === null || this.moving || map?.busy) return;
    const event = map?.events.find((e) => e.id === this.goal);
    this.goal = null;
    if (!event?.alive || !this.map) return;
    const cell = event.cell;
    if (!cell || this.map.grid.distance(this.cell, cell) > 1) return;
    map!.use(event);
  }

  private tapped(): void {
    const { object } = this;
    const map = this.map!;
    const { pointer } = object.scene;
    this.goal = null;
    const event = maps
      .get(object.scene)
      ?.events.find((e) => e.present && e.trigger === 'interact' && hitTest(e, pointer));
    const target = event?.cell;
    if (event && target) {
      // Next to it already: the interactor uses it.
      if (map.grid.distance(this.cell, target) <= 1) return;
      const around = Object.values(STEPS)
        .map(([dx, dy]) => map.grid.step(target, dx, dy))
        .filter((c) => map.grid.contains(c.column, c.row) && !this.isBlocked(c.column, c.row))
        .map((c) => ({ c, far: map.grid.distance(this.cell, c) }))
        .sort((a, b) => a.far - b.far);
      if (around.some(({ c }) => this.moveTo(c.column, c.row))) this.goal = event.id;
      return;
    }
    const cell = map.pickCell(pointer.x, pointer.y);
    if (cell && !this.moveTo(cell.column, cell.row)) {
      // A wall: look at it, at least.
      const { x, y } = map.cellToScene(cell.column, cell.row);
      this.facing = facingTowards(map.grid, this.cell, object, { x, y });
    }
  }
}

/**
 * Behaviors of people on a map, for `static behaviors`. A map can give them to an `Npc` with its
 * `movement` property, without code.
 *
 * @example
 * ```ts
 * import { rpgBehaviors } from '@blacklight/rpg';
 *
 * static behaviors = [rpgBehaviors.hero({ speed: 5 }), behaviors.interactor()];
 * ```
 */
export const rpgBehaviors = {
  /** Walks with the arrows, the stick, or a tap ({@link HeroMovement}). */
  hero:
    (options: HeroOptions = {}) =>
    () =>
      new HeroMovement({ map: true, speed: 5, ...options }),
  /** Walks around at random ({@link Wander}). */
  wander:
    (options: WanderOptions = {}) =>
    () =>
      new Wander(options),
  /** Follows a route ({@link FollowRoute}). */
  route: (options: RouteOptions) => () => new FollowRoute(options),
};

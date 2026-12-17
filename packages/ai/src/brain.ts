// @blacklight-deterministic
import {
  Behavior,
  DMath,
  GridMovement,
  angleDelta,
  boundsOf,
  didYouMean,
  facingOf,
  type Facing,
  type GameObject,
  type ObjectName,
  type Point,
  type Scene,
} from '@blacklight/core';
import { Ground, Surroundings, far, type PathOptions } from './navigate';
import { surroundPoints } from './group';

/**
 * One state of an enemy. `update` runs every step and can return the name of the next state. A
 * state is shared by every object of the class: what one object remembers goes in `me.memory`.
 *
 * @example
 * ```ts
 * import type { State } from '@blacklight/ai';
 *
 * // Shakes for half a second, then charges.
 * const roar: State<'charge'> = {
 *   enter: (me) => me.object.scene.audio.play('roar'),
 *   update: (me) => {
 *     me.lookAt(me.target);
 *     if (me.time > 500) return 'charge';
 *   },
 * };
 * ```
 */
export interface State<N extends string = string> {
  /** The object starts being in this state. */
  enter?(me: Brain<N>): void;
  /** Every step; returns the next state, or nothing to stay. `dt` is in seconds. */
  update?(me: Brain<N>, dt: number): N | undefined | void;
  /** The object leaves this state. */
  leave?(me: Brain<N>): void;
}

/** What an enemy looks for: a name, a tag, a class, or several. */
export type TargetFilter =
  | ObjectName
  | (string & {})
  | (abstract new (...args: never[]) => GameObject)
  | readonly (ObjectName | (string & {}) | (abstract new (...args: never[]) => GameObject))[];

/** What an enemy sees. */
export interface SightOptions {
  /** How far, in px. */
  distance: number;
  /** Width of the cone in degrees; 360 sees all around. @defaultValue `90` */
  angle?: number;
  /** Notices anyone this close, even behind it, in px. @defaultValue `0` */
  near?: number;
  /** Collision layers it sees through although they are solid: glass, water, fences. */
  through?: readonly string[];
  /** Eyes, from the center of its hitbox. @defaultValue the center */
  eyes?: Point;
  /** Time between two looks, in ms. @defaultValue `50` */
  every?: number;
}

/** Options of {@link brain}. */
export interface BrainOptions<S extends string = string> {
  /** State it begins in. */
  start: NoInfer<S>;
  /** Its states, by name: those of `states`, or your own. */
  states: Record<S, State<NoInfer<S>>>;
  /** Walking speed in px/s. @defaultValue `100` */
  speed?: number;
  /** Who it looks for. @defaultValue nobody */
  targets?: TargetFilter;
  /** What it sees. @defaultValue everything: it always knows where its targets are */
  sight?: SightOptions;
  /** Factor on the radius of noises; 0 is deaf. @defaultValue `1` */
  hearing?: number;
  /** Turning speed in degrees per second. @defaultValue `540` */
  turn?: number;
  /** Distance it keeps from other brains, in px; 0 lets them overlap. @defaultValue the size of its body */
  space?: number;
  /** How it finds its way. */
  path?: PathOptions;
  /**
   * `'side'`: walks on the ground, falls, and stops at walls and ledges.
   * @defaultValue `'top'`
   */
  view?: 'top' | 'side';
  /** In a side view, px/s² it falls with. @defaultValue `2000` */
  gravity?: number;
  /** In a side view, deepest step down it takes, in px. @defaultValue `8` */
  drop?: number;
  /** State it goes to when something hurts it. Needs a fighter, such as the one of `@blacklight/action`. */
  onHurt?: NoInfer<S>;
  /** Checked every step before the state: a rule that holds in all of them, such as fleeing when weak. */
  decide?: (me: Brain<NoInfer<S>>) => NoInfer<S> | undefined | void;
}

/**
 * What a brain asks of whatever lets its object fight. Any behavior of the object with these
 * members will do; `fighter()` of `@blacklight/action` has them.
 */
export interface Combatant {
  /** Attacking or unable to act. */
  readonly busy: boolean;
  /** Stopped by a hit: the brain waits. */
  readonly stunned: boolean;
  /** Out of the fight: nobody targets it any more. */
  readonly defeated: boolean;
  /** Starts an attack by name, in a direction in radians. Returns `true` when it started. */
  attack(name: string, options?: { angle?: number }): boolean;
}

/** Options of {@link Brain.moveTo}. */
export interface MoveOptions {
  /** px/s. @defaultValue the brain's `speed` */
  speed?: number;
  /** Stops this close, in px. @defaultValue `4` */
  near?: number;
}

/** What a state remembers for one object: plain data, saved in snapshots. */
export type Memory = Record<string, number | string | boolean | null | undefined | Point | Point[]>;

const EPSILON = 1e-6;
/** Places around a target, worked out once a step for everyone who surrounds it. */
type Places = Map<Brain, Point>;
/** What the brains of a scene share. */
interface Group {
  brains: Set<Brain>;
  around: Surroundings;
  circles: Map<string, Places>;
}
const GROUPS = new WeakMap<Scene<never>, Group>();

function groupOf(scene: Scene<never>): Group {
  let group = GROUPS.get(scene);
  if (!group) {
    const around = new Surroundings(scene);
    const circles = new Map<string, Places>();
    GROUPS.set(scene, (group = { brains: new Set(), around, circles }));
    scene.afterObjects.add(() => {
      around.end();
      circles.clear();
    });
  }
  return group;
}

/** Every brain of a scene, in spawn order. */
export function brainsOf(scene: Scene<never>): Brain[] {
  return [...(GROUPS.get(scene)?.brains ?? [])].sort((a, b) => a.object.id - b.object.id);
}

/** The fighting behavior of an object, if it has one. */
function combatantOf(object: GameObject): Combatant | undefined {
  return object.behaviors.find(
    (b) => 'attack' in b && typeof b.attack === 'function' && 'stunned' in b && 'busy' in b,
  ) as unknown as Combatant | undefined;
}

/**
 * The mind of an enemy: the state it is in, who it looks for, what it sees and hears, and how it
 * walks there. Add it with {@link brain}. All of it is plain data saved in snapshots, so enemies
 * go on where they were after a restore, and online games can run them under rollback.
 *
 * @example
 * ```ts
 * import { Brain } from '@blacklight/ai';
 *
 * // An alarm: every guard comes.
 * for (const guard of this.scene.findAll('Guard')) {
 *   const mind = guard.behavior(Brain)!;
 *   mind.notice(this);
 *   mind.go('search');
 * }
 * ```
 */
export class Brain<S extends string = string> extends Behavior<BrainOptions> {
  readonly name = 'brain';
  override readonly ownsMovement = true;
  /** State it is in. */
  state: S;
  /** Time spent in this state, in ms. */
  time = 0;
  /** Direction it looks in, in radians (0 = right). */
  angle = 0;
  /** Where it was when it appeared. */
  home: Point = { x: 0, y: 0 };
  /** It sees its target now. */
  sees = false;
  /** Time since it last saw its target, in ms. */
  unseen = 0;
  /** Where it last saw, heard or was told of something. */
  lastSeen: Point | null = null;
  /** A noise it heard since its last step. */
  heard: Point | null = null;
  /** Its last way was closed: a wall, a ledge, nowhere to pass. */
  blocked = false;
  /** Points it walks through, the next one first. */
  path: Point[] = [];
  /** @internal It takes a place around its target. */
  flanking = false;
  /** @internal It attacks its target. */
  engaged = false;
  private targetId: number | null = null;
  private entered = false;
  private wasHurt = false;
  private memories: Record<string, Memory> = {};
  private goal: Point | null = null;
  private searchIn = 0;
  private wish: Point = { x: 0, y: 0 };
  private look: number | null = null;

  constructor(options: BrainOptions<S>) {
    super(options as unknown as BrainOptions);
    this.state = options.start;
  }

  override attach(object: GameObject): void {
    super.attach(object);
    this.home = { x: object.x, y: object.y };
    this.angle = object.rotation;
    groupOf(object.scene).brains.add(this as unknown as Brain);
  }

  override detach(object: GameObject): void {
    groupOf(object.scene).brains.delete(this as unknown as Brain);
  }

  /** Who it is after, while they are there. */
  get target(): GameObject | undefined {
    if (this.targetId === null) return undefined;
    const target = this.object.scene.byId(this.targetId);
    return target?.alive && !combatantOf(target)?.defeated ? target : undefined;
  }
  set target(value: GameObject | undefined) {
    this.targetId = value?.id ?? null;
  }

  /** What the current state remembers for this object. Kept when it comes back to the state. */
  get memory(): Memory {
    return (this.memories[this.state] ??= {});
  }

  /** What lets its object fight, if it can. */
  get combatant(): Combatant | undefined {
    return combatantOf(this.object);
  }

  /** The closest of the 8 directions, for animations: `walk-${me.facing}`. */
  get facing(): Facing {
    return facingOf(DMath.cos(this.angle), DMath.sin(this.angle));
  }

  /** It looks to the left, for `sprite.flipX`. */
  get facesLeft(): boolean {
    return DMath.cos(this.angle) < 0;
  }

  /** Distance to its target, or to a point, in px. `Infinity` without one. */
  distance(to: Point | undefined = this.target): number {
    return to ? far(this.object, to) : Infinity;
  }

  /**
   * Goes to another state now. Going to the one it is in starts it again.
   *
   * @throws Error when no state has that name.
   */
  go(name: S): void {
    const next = this.options.states[name];
    if (!next) {
      const known = Object.keys(this.options.states);
      throw new Error(
        `${this.object.objectName} has no state "${name}".${didYouMean(name, known)} States: ${known.join(', ')}.`,
      );
    }
    if (this.entered) this.options.states[this.state]?.leave?.(this as unknown as Brain);
    this.entered = true;
    this.state = name;
    this.time = 0;
    this.stop();
    this.flanking = this.engaged = false;
    next.enter?.(this as unknown as Brain);
  }

  /** Tells it where something is: an alarm, a friend who saw someone. An object becomes its target. */
  notice(what: GameObject | Point): void {
    this.lastSeen = { x: what.x, y: what.y };
    if (!('sceneTransform' in what)) return;
    this.targetId = what.id;
    this.unseen = 0;
  }

  /** Called by the fighter of the object when something hits it. */
  hurtBy(attacker: GameObject | undefined): void {
    this.wasHurt = true;
    if (attacker && this.wants(attacker)) this.notice(attacker);
  }

  /** Whether it looks for an object of this kind. */
  wants(object: GameObject): boolean {
    const { targets } = this.options;
    if (targets === undefined || object === this.object) return false;
    return [targets].flat().some((what) => object.is(what as string));
  }

  /** Whether it sees a point or an object: near enough, in front of it, and no wall in between. */
  canSee(what: GameObject | Point): boolean {
    const { sight } = this.options;
    if (!sight) return true;
    const isObject = 'sceneTransform' in what;
    const from = this.eyes;
    const to = isObject ? centerOf(what) : what;
    const distance = far(from, to);
    if (distance > Math.max(sight.distance, sight.near ?? 0)) return false;
    if (distance > (sight.near ?? 0)) {
      const { angle = 90 } = sight;
      const off = Math.abs(angleDelta(this.angle, DMath.atan2(to.y - from.y, to.x - from.x)));
      if (angle < 360 && off > (angle * DMath.PI) / 360) return false;
    }
    if (distance === 0) return true;
    const wall = groupOf(this.object.scene).around.wall(
      from,
      to,
      (o) =>
        o === this.object ||
        o === what ||
        !!sight.through?.includes(o.collision.layer ?? 'default') ||
        // People do not hide each other.
        !!o.behavior(Brain),
    );
    return wall === undefined;
  }

  /** Where it looks from. */
  get eyes(): Point {
    const { x, y } = centerOf(this.object);
    const eyes = this.options.sight?.eyes;
    return { x: x + (eyes?.x ?? 0) * (this.facesLeft ? -1 : 1), y: y + (eyes?.y ?? 0) };
  }

  /** Turns towards a direction in radians, a point or an object. `undefined` changes nothing. */
  lookAt(what: number | Point | undefined): void {
    if (what === undefined) return;
    this.look =
      typeof what === 'number' ? what : DMath.atan2(what.y - this.object.y, what.x - this.object.x);
  }

  /**
   * Walks towards a point during this step, around walls. Call it every step.
   *
   * @returns `true` once it is there.
   */
  moveTo(point: Point, { speed = this.options.speed ?? 100, near = 4 }: MoveOptions = {}): boolean {
    const { object } = this;
    const grid = object.behavior(GridMovement);
    if (grid) return this.moveOnGrid(grid, point, near);
    const { dt } = object.scene.game.time;
    if (this.options.view === 'side') {
      const dx = point.x - object.x;
      if (Math.abs(dx) <= near) return true;
      this.wish = { x: Math.sign(dx) * Math.min(speed, Math.abs(dx) / dt), y: 0 };
      return false;
    }
    if (far(object, point) <= near && this.path.length <= 1) return true;
    const next = this.nextPoint(point);
    const distance = far(object, next);
    // A goal its body does not fit at: the end of the way is as near as it gets.
    if (next !== point && this.path.length === 1 && distance < 3) return true;
    if (distance < EPSILON) return false;
    const pace = Math.min(speed, distance / dt);
    this.wish = {
      x: ((next.x - object.x) / distance) * pace,
      y: ((next.y - object.y) / distance) * pace,
    };
    return false;
  }

  /** Walks away from a point during this step, where there is room. */
  moveAway(from: Point, { speed }: Pick<MoveOptions, 'speed'> = {}): void {
    const { object, memory } = this;
    const away = DMath.atan2(object.y - from.y, object.x - from.x);
    if (this.options.view === 'side') {
      this.moveTo({ x: object.x + (object.x < from.x ? -200 : 200), y: object.y }, { speed });
      return;
    }
    const last = memory.away as Point | null | undefined;
    const since = (memory.awaySince as number | undefined) ?? Infinity;
    memory.awaySince = since + object.scene.game.time.dt * 1000;
    let goal = last;
    if (!goal || since > 350 || far(object, goal) < 8) {
      const ground = this.ground();
      const b = object.scene.bounds;
      const reach = Math.max(80, ground.size * 3);
      let best = -Infinity;
      for (const turn of [0, 1, -1, 2, -2, 3, -3, 4]) {
        const angle = away + (turn * DMath.PI) / 4;
        const to = {
          x: object.x + DMath.cos(angle) * reach,
          y: object.y + DMath.sin(angle) * reach,
        };
        const inside = to.x > b.x && to.y > b.y && to.x < b.x + b.width && to.y < b.y + b.height;
        if (!inside || !ground.clear(object, to)) continue;
        // A step in the same direction as before rather than turning back and forth in a corner.
        const score = far(to, from) - Math.abs(turn) - (last ? far(to, last) * 0.1 : 0);
        if (score <= best) continue;
        best = score;
        goal = to;
      }
      memory.away = goal ?? null;
      memory.awaySince = 0;
    }
    if (goal) this.moveTo(goal, { speed });
    this.blocked = !goal;
  }

  /**
   * Its place around a target among all those who surround it, `distance` px away. Pass it to
   * {@link Brain.moveTo}.
   */
  surround(target: GameObject, distance: number): Point {
    this.flanking = true;
    const { scene } = this.object;
    const { circles, around } = groupOf(scene);
    const key = `${target.id} ${distance}`;
    let places = circles.get(key);
    // Someone who joins in the middle of a step makes a new circle.
    if (!places?.has(this as unknown as Brain)) {
      const group = brainsOf(scene).filter(
        (b) => b.flanking && b.targetId === target.id && b.object.alive,
      );
      const points = surroundPoints(
        group.map((b) => b.object),
        target,
        distance,
      );
      places = new Map(group.map((b, i) => [b, points[i]!]));
      circles.set(key, places);
    }
    const place = places.get(this as unknown as Brain)!;
    // A place behind a wall is no use: stay on this side of it.
    const wall = around.wall(target, place, (o) => o === target || !!o.behavior(Brain));
    if (wall === undefined) return place;
    const keep = Math.max(0, wall - this.ground().size / 2 - 2) / distance;
    return {
      x: target.x + (place.x - target.x) * keep,
      y: target.y + (place.y - target.y) * keep,
    };
  }

  /** How many others attack its target now. */
  get attackers(): number {
    return brainsOf(this.object.scene).filter(
      (b) => b.engaged && b.targetId === this.targetId && b !== (this as unknown as Brain),
    ).length;
  }

  /** Stays where it is and forgets its way. */
  stop(): void {
    this.wish = { x: 0, y: 0 };
    this.path = [];
    this.goal = null;
    this.searchIn = 0;
    this.blocked = false;
    const grid = this.object.behavior(GridMovement);
    if (grid) grid.path = [];
  }

  override update(object: GameObject, dt: number): void {
    const ms = dt * 1000;
    const fight = this.combatant;
    groupOf(object.scene).around.begin();
    this.wish = { x: 0, y: 0 };
    this.look = null;
    if (fight?.stunned || fight?.defeated) {
      this.walk(object, dt, false);
      return;
    }
    // A hot reload can remove the state it was in.
    if (!this.options.states[this.state]) this.go(this.options.start as S);
    if (!this.entered) this.go(this.state);
    this.time += ms;
    this.searchIn = Math.max(0, this.searchIn - ms);
    this.perceive(ms);
    const next = this.think(dt);
    this.heard = null;
    this.wasHurt = false;
    if (next !== undefined) {
      this.wish = { x: 0, y: 0 };
      this.go(next);
    }
    if (!object.alive) return;
    this.walk(object, dt, !fight?.busy);
  }

  private think(dt: number): S | undefined {
    const { options } = this;
    const me = this as unknown as Brain;
    const decided = options.decide?.(me);
    if (decided && decided !== this.state) return decided as S;
    if (this.wasHurt && options.onHurt && options.onHurt !== this.state) return options.onHurt as S;
    const next = options.states[this.state]?.update?.(me, dt);
    return next ? (next as S) : undefined;
  }

  private perceive(ms: number): void {
    const { object, options } = this;
    if (options.targets === undefined) return;
    const { scene } = object;
    const every = Math.max(
      1,
      Math.round((options.sight?.every ?? 50) / (scene.game.time.dt * 1000)),
    );
    // Not everyone looks on the same step.
    if (every === 1 || this.time <= ms || (scene.steps + object.id) % every === 0) {
      const { target } = this;
      let found = target && this.canSee(target) ? target : undefined;
      if (!found) {
        let least = Infinity;
        for (const other of scene.objects) {
          if (!other.alive || !this.wants(other) || combatantOf(other)?.defeated) continue;
          const distance = far(object, other);
          if (distance >= least || !this.canSee(other)) continue;
          least = distance;
          found = other;
        }
      }
      this.sees = !!found;
      if (found) this.targetId = found.id;
    }
    const { target } = this;
    if (this.sees && target) {
      this.unseen = 0;
      this.lastSeen = { x: target.x, y: target.y };
    } else {
      this.sees = false;
      this.unseen += ms;
    }
  }

  /** @internal What is solid for it: not its target, nor others who move. */
  ground(): Ground {
    const { around } = groupOf(this.object.scene);
    return new Ground(this.object, around, (o) => o.id === this.targetId || !!o.behavior(Brain));
  }

  /** The point to walk to now on the way to `goal`. */
  private nextPoint(goal: Point): Point {
    const { object, options } = this;
    const movedOn = !this.goal || far(this.goal, goal) > 16;
    if (this.searchIn <= 0 && (movedOn || this.blocked || this.path.length > 1)) {
      const route = this.ground().route(goal, options.path ?? {});
      this.blocked = !route;
      this.path = route ?? [{ x: goal.x, y: goal.y }];
      this.goal = { x: goal.x, y: goal.y };
      // A search that fails looks at every cell: it is not worth doing often.
      this.searchIn = (options.path?.every ?? 400) * (route ? 1 : 3);
    }
    while (this.path.length > 1 && far(object, this.path[0]!) < 3) this.path.shift();
    const last = this.path.at(-1);
    const gets = !last || !this.goal || far(last, this.goal) < 1;
    return this.path.length > 1 || !gets ? this.path[0]! : goal;
  }

  private moveOnGrid(grid: GridMovement, point: Point, near: number): boolean {
    const { object } = this;
    const { map } = grid;
    const { cellSize = 1 } = grid.options;
    const size = typeof cellSize === 'number' ? { width: cellSize, height: cellSize } : cellSize;
    const goal = map
      ? map.cellAt(point.x, point.y)
      : { column: Math.floor(point.x / size.width), row: Math.floor(point.y / size.height) };
    const { cell } = grid;
    this.look = facingAngle(grid.facing);
    if ((cell.column === goal.column && cell.row === goal.row) || far(object, point) <= near) {
      grid.path = [];
      return !grid.moving;
    }
    if (this.searchIn > 0) return false;
    this.searchIn = this.options.path?.every ?? 400;
    const beside = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ].map(([dx, dy]) =>
      map ? map.grid.step(goal, dx!, dy!) : { column: goal.column + dx!, row: goal.row + dy! },
    );
    const here = (c: { column: number; row: number }) =>
      Math.abs(c.column - cell.column) + Math.abs(c.row - cell.row);
    beside.sort((a, b) => here(a) - here(b));
    // Next to someone who fills the cell: that is as near as it gets.
    if (beside.some((c) => here(c) === 0) && grid.isBlocked(goal.column, goal.row)) {
      grid.path = [];
      return true;
    }
    this.blocked = ![goal, ...beside].some((c) => grid.moveTo(c.column, c.row));
    return false;
  }

  /** Push away from other brains that are too close, at most 1 long. */
  private separation(object: GameObject): Point {
    const { x: bx, width, height } = boundsOf(object);
    const space = this.options.space ?? (Number.isFinite(bx) ? Math.max(width, height) : 0);
    const push = { x: 0, y: 0 };
    if (space <= 0) return push;
    for (const other of groupOf(object.scene).brains) {
      const o = other.object;
      if (o === object || !o.alive) continue;
      const dx = object.x - o.x;
      const dy = object.y - o.y;
      if (Math.abs(dx) >= space || Math.abs(dy) >= space) continue;
      const distance = DMath.hypot(dx, dy);
      if (distance >= space) continue;
      const force = 1 - distance / space;
      if (distance > 0) {
        push.x += (dx / distance) * force;
        push.y += (dy / distance) * force;
      } else {
        // On the same spot: each leaves its own way.
        push.x += DMath.cos(object.id * 2.4);
        push.y += DMath.sin(object.id * 2.4);
      }
    }
    const length = DMath.hypot(push.x, push.y);
    return length > 1 ? { x: push.x / length, y: push.y / length } : push;
  }

  private walk(object: GameObject, dt: number, free: boolean): void {
    if (object.behavior(GridMovement)) {
      this.turn(dt);
      return;
    }
    const { view, speed = 100 } = this.options;
    if (view === 'side') return this.walkSideways(object, dt, free);
    let { x, y } = this.wish;
    const wanted = DMath.hypot(x, y);
    if (free) {
      const push = this.separation(object);
      const pace = Math.max(speed, wanted);
      x += push.x * pace;
      y += push.y * pace;
      const length = DMath.hypot(x, y);
      // A nudge that would barely move it only makes it shiver.
      if (wanted === 0 && length < pace * 0.1) x = y = 0;
      else if (length > pace) {
        x *= pace / length;
        y *= pace / length;
      }
    }
    if (wanted > 0) this.look ??= DMath.atan2(this.wish.y, this.wish.x);
    this.turn(dt);
    // The path goes around walls; `slide` follows slanted ones instead of stopping at them.
    const result = object.move(x * dt, y * dt, 0, 1);
    if (wanted > 0 && result.blockedX && result.blockedY) this.blocked = true;
    object.velocity.set(x, y);
  }

  private walkSideways(object: GameObject, dt: number, free: boolean): void {
    const { gravity = 2000, drop = 8, speed = 100 } = this.options;
    const { collisions } = object.scene;
    const v = object.velocity;
    let { x } = this.wish;
    const onGround = v.y >= 0 && collisions.blockedAt(object, 0, 1);
    if (free) x = clampTo(x + this.separation(object).x * speed, Math.max(speed, Math.abs(x)));
    if (x !== 0 && onGround) {
      const body = boundsOf(object);
      const ahead = Math.sign(x) * (body.width / 2 + Math.abs(x) * dt);
      const ledge = !collisions.blockedAt(object, ahead, drop);
      if (ledge) x = 0;
      this.blocked = ledge;
    }
    if (this.wish.x !== 0) this.look ??= this.wish.x < 0 ? DMath.PI : 0;
    // On its side there is no halfway: it faces left or right.
    if (this.look !== null) this.angle = DMath.cos(this.look) < 0 ? DMath.PI : 0;
    const result = object.move(x * dt, 0, onGround ? 1 : 0);
    if (result.blockedX) {
      x = 0;
      this.blocked = true;
    }
    const fall = v.y + gravity * dt;
    const down = object.move(0, fall * dt);
    v.set(x, down.blockedY ? 0 : fall);
  }

  private turn(dt: number): void {
    if (this.look === null) return;
    const most = ((this.options.turn ?? 540) * DMath.PI * dt) / 180;
    const delta = angleDelta(this.angle, this.look);
    this.angle += Math.max(-most, Math.min(most, delta));
    // Kept between -π and π: an angle that grows for hours loses digits.
    this.angle = angleDelta(0, this.angle);
  }
}

function clampTo(value: number, most: number): number {
  return Math.max(-most, Math.min(most, value));
}

const FACING_ORDER: readonly Facing[] = [
  'right',
  'downright',
  'down',
  'downleft',
  'left',
  'upleft',
  'up',
  'upright',
];

function facingAngle(facing: Facing): number {
  return (FACING_ORDER.indexOf(facing) * DMath.PI) / 4;
}

function centerOf(object: GameObject): Point {
  const b = boundsOf(object);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/**
 * Makes a noise: every brain within `radius` px hears it, and its state can go and look. A noise
 * goes through walls; `by` does not hear itself.
 *
 * @example
 * ```ts
 * import { makeNoise } from '@blacklight/ai';
 *
 * // Running is heard, walking is not.
 * if (this.velocity.length > 200) makeNoise(this.scene, { x: this.x, y: this.y, radius: 160, by: this });
 * ```
 */
export function makeNoise(
  scene: Scene<never>,
  noise: { x: number; y: number; radius: number; by?: GameObject },
): void {
  for (const mind of GROUPS.get(scene)?.brains ?? []) {
    if (!mind.object.alive || mind.object === noise.by) continue;
    const reach = noise.radius * (mind.options.hearing ?? 1);
    const distance = far(mind.object, noise);
    if (distance > reach || reach <= 0) continue;
    // Of two noises in a step, the nearest.
    if (mind.heard && far(mind.object, mind.heard) <= distance) continue;
    mind.heard = { x: noise.x, y: noise.y };
  }
}

/** What {@link brain} returns: an entry of `static behaviors` that knows the names of its states. */
export interface BrainSpec<S extends string> {
  (): Brain<S>;
  /** The brain of an object made with this spec, typed with its states. */
  of(object: GameObject): Brain<S>;
}

/**
 * Gives an object a mind: states, senses and movement. Keep the result in a constant to get typed
 * state names from `.of(object)`. The names that states go to are checked by TypeScript.
 *
 * @example
 * ```ts
 * import { Sprite } from '@blacklight/core';
 * import { brain, states } from '@blacklight/ai';
 *
 * const guard = brain({
 *   start: 'patrol',
 *   speed: 70,
 *   targets: 'Hero',
 *   sight: { distance: 220, angle: 80 },
 *   states: {
 *     patrol: states.patrol({ radius: 120, onSight: 'chase', onSound: 'search' }),
 *     chase: states.chase({ speed: 130, onLost: 'search' }),
 *     search: states.search({ onSight: 'chase', onDone: 'return' }),
 *     return: states.returnHome({ onSight: 'chase', onDone: 'patrol' }),
 *   },
 * });
 *
 * export class Guard extends Sprite {
 *   static behaviors = [guard];
 *   update() {
 *     this.play(`${guard.of(this).state === 'chase' ? 'run' : 'walk'}-${guard.of(this).facing}`);
 *   }
 * }
 * ```
 */
export function brain<const S extends string>(options: BrainOptions<S>): BrainSpec<S> {
  return Object.assign(() => new Brain<S>(options), {
    of(object: GameObject): Brain<S> {
      const found = object.behavior(Brain);
      if (!found)
        throw new Error(
          `${object.objectName} has no brain: add brain({ … }) to its \`static behaviors\`.`,
        );
      return found as unknown as Brain<S>;
    },
  });
}

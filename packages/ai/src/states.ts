// @blacklight-deterministic
import { DMath, type GameObject, type Point } from '@blacklight/core';
import { brainsOf, type Brain, type State } from './brain';
import { formationOffset, type Formation } from './group';
import { far } from './navigate';

/** Where a calm state goes when it notices something. */
export interface Alerts<N extends string> {
  /** It sees a target. */
  onSight?: N;
  /** It hears a noise. The place of the noise is then `me.lastSeen`. */
  onSound?: N;
}

/** Options of `states.idle`. */
export interface IdleOptions<N extends string> extends Alerts<N> {
  /** Time before `onDone`, in ms. @defaultValue no end */
  time?: number;
  /** The time is over. */
  onDone?: N;
}

/** Options of `states.patrol`: `points`, or a `radius` to wander in. */
export interface PatrolStateOptions<N extends string> extends Alerts<N> {
  /** Points to walk through, or a function that gives those of one object. */
  points?: readonly Point[] | ((object: GameObject) => readonly Point[]);
  /** The points are counted from where the object appeared. @defaultValue `false` */
  relative?: boolean;
  /** After the last point: back to the first, or back along the way. @defaultValue `'loop'` */
  order?: 'loop' | 'back-and-forth';
  /** Without `points`: walks to random places this far from its home, in px. @defaultValue `120` */
  radius?: number;
  /** Rest at each point, in ms. @defaultValue `600` */
  wait?: number;
  /** px/s. @defaultValue the brain's `speed` */
  speed?: number;
}

/** Options of `states.chase`. */
export interface ChaseOptions<N extends string> {
  /** px/s. @defaultValue the brain's `speed` */
  speed?: number;
  /** Time it still knows where its target is once out of sight, in ms. @defaultValue `800` */
  memory?: number;
  /** It has lost its target. */
  onLost: N;
  /** Distance of `onClose`, in px. @defaultValue `40` */
  close?: number;
  /** It is close enough. */
  onClose?: N;
  /** Takes a place around the target at this distance, in px, spread with the others who do. */
  surround?: number;
  /** Most who attack the same target at once; the others wait in their place. @defaultValue no limit */
  maxAttackers?: number;
}

/** Options of `states.attack`. */
export interface AttackStateOptions<N extends string, A extends string = string> {
  /** The fighter the names of `use` belong to, so TypeScript checks them: `kit: wolfFighter`. */
  kit?: {
    /** Attacks by name. */
    readonly attacks: Readonly<Record<A, unknown>>;
  };
  /** Attack to start, or several one after the other: a combo. */
  use?: NoInfer<A> | readonly NoInfer<A>[];
  /** Picks one of `use` at random instead. @defaultValue `false` */
  random?: boolean;
  /** Called at the moment of the attack, with or without `use`: shoot, jump, shout. */
  strike?: (me: Brain<N>) => void;
  /** Time it faces its target before the attack, in ms: what the player reads. @defaultValue `200` */
  windup?: number;
  /** Time it rests after the attack, in ms. @defaultValue `400` */
  rest?: number;
  /** The attack and the rest are over. */
  onDone: N;
}

/** Options of `states.flee`. */
export interface FleeOptions<N extends string> {
  /** Distance where it feels safe, in px. @defaultValue `300` */
  distance?: number;
  /** px/s. @defaultValue the brain's `speed` */
  speed?: number;
  /** Least time it flees, in ms. @defaultValue `500` */
  time?: number;
  /** It is far enough, or its target is gone. */
  onDone: N;
}

/** Options of `states.search`. */
export interface SearchOptions<N extends string> extends Alerts<N> {
  /** Time it searches once it is there, in ms. @defaultValue `4000` */
  time?: number;
  /** How far around it looks, in px. @defaultValue `90` */
  radius?: number;
  /** px/s. @defaultValue the brain's `speed` */
  speed?: number;
  /** It found nobody. */
  onDone: N;
}

/** Options of `states.returnHome`. */
export interface ReturnOptions<N extends string> extends Alerts<N> {
  /** px/s. @defaultValue the brain's `speed` */
  speed?: number;
  /** Where to, instead of where it appeared. */
  to?: (me: Brain<N>) => Point;
  /** It is there. */
  onDone: N;
}

/** Options of `states.follow`. */
export interface FollowOptions<N extends string> extends Alerts<N> {
  /** Name, tag or class of who leads; the nearest one when there are several. */
  leader: string | (abstract new (...args: never[]) => GameObject);
  /** How the group stands behind the leader. @defaultValue `'wedge'` */
  formation?: Formation;
  /** Distance between two members, in px. @defaultValue `40` */
  spacing?: number;
  /** px/s. @defaultValue the brain's `speed` */
  speed?: number;
  /** There is no leader any more. */
  onLost?: N;
}

/** Looks and listens; the same in every calm state. */
function alerted<N extends string>(me: Brain<N>, { onSight, onSound }: Alerts<N>): N | undefined {
  if (onSight && me.sees) return onSight;
  if (onSound && me.heard) {
    me.lastSeen = me.heard;
    return onSound;
  }
  return undefined;
}

function idle<const N extends string = never>(options: IdleOptions<N> = {}): State<N> {
  return {
    update(me) {
      const alert = alerted(me, options);
      if (alert) return alert;
      if (options.onDone && me.time >= (options.time ?? Infinity) - 1e-6) return options.onDone;
      return undefined;
    },
  };
}

function patrol<const N extends string = never>(options: PatrolStateOptions<N> = {}): State<N> {
  const { points, relative, radius = 120, wait = 600, speed, order = 'loop' } = options;
  const place = (me: Brain<N>, index: number): Point | undefined => {
    const list = typeof points === 'function' ? points(me.object) : points;
    const p = list?.[index];
    return p && relative ? { x: me.home.x + p.x, y: me.home.y + p.y } : p;
  };
  const size = (me: Brain<N>) =>
    (typeof points === 'function' ? points(me.object) : points)?.length ?? 0;
  const somewhere = (me: Brain<N>): Point => {
    const { random, bounds: b } = me.object.scene;
    const ground = me.ground();
    for (let i = 0; i < 8; i++) {
      const p = {
        x: me.home.x + random.float(-radius, radius),
        y: me.home.y + random.float(-radius, radius),
      };
      const inside = p.x > b.x && p.y > b.y && p.x < b.x + b.width && p.y < b.y + b.height;
      if (inside && far(p, me.home) <= radius && ground.free(p.x, p.y)) return p;
    }
    return me.home;
  };
  return {
    enter(me) {
      me.memory.rest = 0;
      const count = size(me);
      // Back from a chase: the round goes on at the nearest point.
      if (count > 0 && me.memory.next !== undefined) {
        let best = 0;
        for (let i = 1; i < count; i++)
          if (me.distance(place(me, i)) < me.distance(place(me, best))) best = i;
        me.memory.next = best;
      }
      if (count === 0) me.memory.spot = null;
      me.memory.next ??= 0;
      me.memory.way ??= 1;
    },
    update(me, dt) {
      const alert = alerted(me, options);
      if (alert) return alert;
      const { memory } = me;
      const rest = Math.max(0, (memory.rest as number) - dt * 1000);
      memory.rest = rest < 1e-6 ? 0 : rest;
      if (memory.rest > 0) return undefined;
      const count = size(me);
      const next = memory.next as number;
      if (count === 0) memory.spot ??= somewhere(me);
      const goal = count === 0 ? (memory.spot as Point) : place(me, next % count)!;
      const there = me.moveTo(goal, { speed });
      // A closed way: the next point may be open. On the ground, a ledge or a wall ends the walk.
      const stuck = me.blocked && me.time > 100;
      if (!there && !stuck) return undefined;
      me.stop();
      memory.rest = wait;
      memory.spot = null;
      if (count < 2) return undefined;
      let way = memory.way as number;
      if (order === 'back-and-forth' && (next + way < 0 || next + way >= count)) way = -way;
      memory.way = way;
      memory.next = (next + way + count) % count;
      return undefined;
    },
  };
}

function chase<const N extends string = never>(options: ChaseOptions<N>): State<N> {
  const { speed, memory = 800, onLost, onClose, close = 40, surround, maxAttackers } = options;
  return {
    update(me) {
      const { target } = me;
      if (!target) return onLost;
      const knows = me.sees || me.unseen <= memory;
      if (!knows) return onLost;
      me.lastSeen = { x: target.x, y: target.y };
      const distance = me.distance();
      const turn = maxAttackers === undefined || me.attackers < maxAttackers;
      if (onClose && me.sees && distance <= close && turn) return onClose;
      if (surround === undefined) {
        me.moveTo(target, { speed, near: onClose ? Math.min(close * 0.8, close - 2) : 4 });
        me.lookAt(distance < close * 2 ? target : undefined);
        return undefined;
      }
      const place = me.surround(target, surround);
      // Its place first, then its turn to attack; it keeps the turn until it is there.
      if (me.engaged) me.engaged = distance < surround * 1.5;
      else me.engaged = !!onClose && turn && far(me.object, place) < surround * 0.5;
      if (me.engaged) me.moveTo(target, { speed, near: close * 0.8 });
      else me.moveTo(place, { speed, near: 6 });
      if (me.sees) me.lookAt(target);
      return undefined;
    },
  };
}

function attack<const N extends string = never, const A extends string = string>(
  options: AttackStateOptions<N, A>,
): State<N> {
  const { use, random, strike, windup = 200, rest = 400, onDone } = options;
  const all = use === undefined ? [] : ([use].flat() as string[]);
  return {
    enter(me) {
      me.engaged = true;
      Object.assign(me.memory, { step: 0, struck: false, rest: null, pick: null });
    },
    update(me, dt) {
      const { memory, target, combatant } = me;
      if (memory.rest !== null) {
        me.lookAt(target);
        const left = (memory.rest as number) - dt * 1000;
        memory.rest = left;
        return left <= 1e-6 ? onDone : undefined;
      }
      if (!memory.struck) {
        if (!target) return onDone;
        me.lookAt(target);
        if (me.time < windup - 1e-6) return undefined;
        memory.struck = true;
        if (random && all.length > 0) memory.pick = me.object.scene.random.int(0, all.length - 1);
        strike?.(me);
      }
      const list = random ? all.slice(memory.pick as number, (memory.pick as number) + 1) : all;
      const step = memory.step as number;
      if (step < list.length) {
        if (!combatant)
          throw new Error(
            `${me.object.objectName} cannot attack: \`states.attack({ use })\` needs a behavior that fights, such as fighter() of @blacklight/action. Without one, write \`strike\`.`,
          );
        // Each attack of a combo is aimed again.
        const angle = target && DMath.atan2(target.y - me.object.y, target.x - me.object.x);
        if (combatant.attack(list[step]!, { angle: angle ?? me.angle })) {
          memory.step = step + 1;
          memory.waited = 0;
        } else {
          // An attack that recovers, or a fighter that never gets free: give up after a second.
          memory.waited = ((memory.waited as number | undefined) ?? 0) + dt * 1000;
          if (memory.waited > 1000) {
            memory.waited = 0;
            return onDone;
          }
        }
        return undefined;
      }
      if (!combatant?.busy) memory.rest = rest;
      return undefined;
    },
  };
}

function flee<const N extends string = never>(options: FleeOptions<N>): State<N> {
  const { distance = 300, speed, time = 500, onDone } = options;
  return {
    enter(me) {
      me.memory.away = null;
    },
    update(me) {
      const { target } = me;
      if (!target || (me.distance() >= distance && me.time >= time)) return onDone;
      me.moveAway(target, { speed });
      return undefined;
    },
  };
}

function search<const N extends string = never>(options: SearchOptions<N>): State<N> {
  const { time = 4000, radius = 90, speed, onDone } = options;
  return {
    enter(me) {
      const at = me.lastSeen ?? me.object;
      Object.assign(me.memory, {
        place: { x: at.x, y: at.y },
        spot: { x: at.x, y: at.y },
        there: null,
        pause: 0,
        look: 0,
      });
    },
    update(me, dt) {
      if (options.onSight && me.sees) return options.onSight;
      const { memory } = me;
      const ms = dt * 1000;
      // A new noise moves the search.
      if (me.heard) {
        memory.place = memory.spot = me.heard;
        memory.there = null;
        memory.pause = 0;
      }
      if (memory.there !== null) {
        memory.there = (memory.there as number) + ms;
        if (memory.there >= time - 1e-6) return onDone;
      }
      if ((memory.pause as number) > 0) {
        memory.pause = Math.max(0, (memory.pause as number) - ms);
        me.lookAt(memory.look as number);
        return undefined;
      }
      const { random } = me.object.scene;
      if (!me.moveTo(memory.spot as Point, { speed, near: 8 }) && !me.blocked) return undefined;
      me.stop();
      memory.there ??= 0;
      memory.pause = random.float(300, 700);
      memory.look = me.angle + random.float(-2, 2);
      const place = memory.place as Point;
      const ground = me.ground();
      for (let i = 0; i < 6; i++) {
        const angle = random.float(0, 2 * DMath.PI);
        const reach = random.float(radius / 3, radius);
        const spot = {
          x: place.x + DMath.cos(angle) * reach,
          y: place.y + DMath.sin(angle) * reach,
        };
        if (!ground.clear(me.object, spot)) continue;
        memory.spot = spot;
        break;
      }
      return undefined;
    },
  };
}

function returnHome<const N extends string = never>(options: ReturnOptions<N>): State<N> {
  const { speed, onDone } = options;
  return {
    update(me) {
      const alert = alerted(me, options);
      if (alert) return alert;
      const there = me.moveTo(options.to?.(me) ?? me.home, { speed });
      // On the ground it may be unable to climb back: where it stands is home enough.
      const stuck = me.blocked && me.options.view === 'side' && me.time > 500;
      return there || stuck ? onDone : undefined;
    },
  };
}

function follow<const N extends string = never>(options: FollowOptions<N>): State<N> {
  const { leader, formation = 'wedge', spacing = 40, speed, onLost } = options;
  const leaderOf = (object: GameObject): GameObject | undefined => {
    let best: GameObject | undefined;
    for (const other of object.scene.findAll(leader as string))
      if (other !== object && (!best || far(object, other) < far(object, best))) best = other;
    return best;
  };
  return {
    update(me) {
      const alert = alerted(me, options);
      if (alert) return alert;
      const { object, memory } = me;
      const first = leaderOf(object);
      if (!first) return onLost;
      memory.leader = first.id;
      const { x, y } = first.velocity;
      // A leader who stops keeps facing the same way.
      if (Math.abs(x) > 1 || Math.abs(y) > 1) memory.heading = DMath.atan2(y, x);
      const heading = (memory.heading as number | undefined) ?? first.rotation;
      const group = brainsOf(object.scene).filter(
        (b) => b.state === me.state && b.memory.leader === first.id && b.object.alive,
      );
      const at = formationOffset(
        formation,
        Math.max(0, group.indexOf(me as unknown as Brain)),
        group.length,
        spacing,
      );
      const cos = DMath.cos(heading);
      const sin = DMath.sin(heading);
      const place = { x: first.x + at.x * cos - at.y * sin, y: first.y + at.x * sin + at.y * cos };
      if (me.moveTo(place, { speed, near: 5 })) me.lookAt(heading);
      return undefined;
    },
  };
}

/** The ready-made states of {@link states}: each takes its options and returns a state for `brain`. */
export interface ReadyStates {
  /** Stands still. */
  idle<const N extends string = never>(options?: IdleOptions<N>): State<N>;
  /** Walks along points, or around its home. */
  patrol<const N extends string = never>(options?: PatrolStateOptions<N>): State<N>;
  /** Runs after its target, alone or with others around it. */
  chase<const N extends string = never>(options: ChaseOptions<N>): State<N>;
  /** Faces its target, attacks, rests. */
  attack<const N extends string = never, const A extends string = string>(
    options: AttackStateOptions<N, A>,
  ): State<N>;
  /** Runs away from its target. */
  flee<const N extends string = never>(options: FleeOptions<N>): State<N>;
  /** Goes where it last saw or heard something and looks around. */
  search<const N extends string = never>(options: SearchOptions<N>): State<N>;
  /** Walks back to where it appeared. */
  returnHome<const N extends string = never>(options: ReturnOptions<N>): State<N>;
  /** Keeps its place in a formation behind a leader. */
  follow<const N extends string = never>(options: FollowOptions<N>): State<N>;
}

/**
 * Ready-made states for {@link brain}. The `on…` options name the state that comes next.
 *
 * @example
 * ```ts
 * import { brain, states } from '@blacklight/ai';
 *
 * const rat = brain({
 *   start: 'wander',
 *   targets: 'Cat',
 *   states: {
 *     wander: states.patrol({ radius: 80, onSight: 'flee' }),
 *     flee: states.flee({ speed: 160, distance: 240, onDone: 'wander' }),
 *   },
 *   sight: { distance: 120, angle: 200 },
 * });
 * ```
 */
export const states: ReadyStates = {
  idle,
  patrol,
  chase,
  attack,
  flee,
  search,
  returnHome,
  follow,
};

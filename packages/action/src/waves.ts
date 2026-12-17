// @blacklight-deterministic
import {
  GameObject,
  didYouMean,
  type GameObjectClass,
  type ObjectName,
  type Point,
  type Rect,
} from '@blacklight/core';
import { Fighter } from './fighter';
import { countdown, reached } from './shapes';

/** Where enemies appear: a point, several points in turn, or anywhere in a rectangle. */
export type SpawnPlace = Point | readonly Point[] | Rect;

/** Enemies of one kind in a wave. */
export interface WaveGroup<P extends string = string> {
  /** Class or name of the object. */
  spawn: GameObjectClass | ObjectName;
  /** How many. @defaultValue `1` */
  count?: number;
  /** Where, one of `places`; in turn when there are several. */
  at: P | readonly P[];
  /** Time before the first one, in ms. @defaultValue `0` */
  delay?: number;
  /** Time between two of them, in ms. @defaultValue `0` */
  every?: number;
  /** Properties given to `spawn`, such as `layer` or the fields of the class. */
  props?: Record<string, unknown>;
}

/** One wave. */
export interface Wave<P extends string = string> {
  /** Name for the game: `'boss'`, a title to show. */
  name?: string;
  /** Who comes. */
  groups: readonly WaveGroup<P>[];
  /** Most enemies at once; the others wait. @defaultValue no limit */
  max?: number;
  /**
   * When it ends: once all of its enemies are gone, or this long after it started, in ms.
   * @defaultValue `'cleared'`
   */
  until?: 'cleared' | number;
  /** Time before the next one, in ms. @defaultValue `1000` */
  rest?: number;
}

/** The waves of a level, for {@link defineWaves}. */
export interface WaveSet<P extends string = string> {
  /** Places of the scene, by name. */
  places: Record<P, SpawnPlace>;
  /** The waves, in order. */
  waves: readonly Wave<NoInfer<P>>[];
  /** Starts over after the last wave, with more enemies each time. */
  endless?: {
    /** Factor on the counts at each round. @defaultValue `1.25` */
    growth?: number;
    /** First wave of the next rounds, from 0. @defaultValue `0` */
    from?: number;
  };
}

/** A wave that starts or ends, given to the methods of {@link WaveSpawner} and to the scene's events. */
export interface WaveInfo {
  /** Wave since the start, from 1. */
  number: number;
  /** Its place in the data, from 0. */
  index: number;
  /** Its name in the data. */
  name: string | undefined;
  /** Times the waves started over. */
  round: number;
}

/**
 * Waves of enemies as data. Names of places are checked by TypeScript, and again here for data that
 * comes from elsewhere.
 *
 * @throws Error when a group uses a place that does not exist.
 * @example
 * ```ts
 * import { defineWaves } from '@blacklight/action';
 *
 * export const waves = defineWaves({
 *   places: { gate: { x: 40, y: 180 }, roof: { x: 100, y: 20, width: 400, height: 10 } },
 *   waves: [
 *     { groups: [{ spawn: 'Bat', count: 4, at: 'roof', every: 600 }] },
 *     { name: 'boss', groups: [{ spawn: 'Ogre', at: 'gate' }], rest: 3000 },
 *   ],
 * });
 * ```
 */
export function defineWaves<const P extends string>(set: WaveSet<P>): WaveSet<P> {
  const known = Object.keys(set.places);
  if (set.waves.length === 0) throw new Error('defineWaves needs at least one wave.');
  set.waves.forEach((wave, i) => {
    for (const group of wave.groups)
      for (const place of [group.at].flat() as string[])
        if (!known.includes(place))
          throw new Error(
            `Wave ${i + 1} spawns at "${place}", which \`places\` does not have.${didYouMean(place, known)} Places: ${known.join(', ') || 'none'}.`,
          );
  });
  return set;
}

/**
 * Runs the waves of `static waves` in a scene. Subclass it, spawn it, and react in its methods or
 * to the scene's `wave-start`, `wave-end` and `waves-done` events. Where it is in the waves is
 * saved in snapshots.
 *
 * @example
 * ```ts
 * import { WaveSpawner } from '@blacklight/action';
 *
 * export class ArenaWaves extends WaveSpawner {
 *   static waves = waves;
 *   onWaveStart({ number }) {
 *     this.scene.audio.play(number === 1 ? 'gong' : 'drum');
 *   }
 * }
 * // In the scene: this.spawn(ArenaWaves);
 * ```
 */
export class WaveSpawner extends GameObject {
  /** The waves it runs. */
  static waves: WaveSet | undefined;
  /** Starts by itself; otherwise call {@link WaveSpawner.start}. */
  autoStart = true;
  /** Waves started so far: 0 before the first. */
  number = 0;
  /** Place of the current wave in the data. */
  index = 0;
  /** Times the waves started over. */
  round = 0;
  /** `'idle'` before the start, `'done'` after the last wave. */
  phase: 'idle' | 'rest' | 'wave' | 'done' = 'idle';
  /** Time left before the next wave, in ms. */
  restLeft = 0;
  /** Ids of its enemies still there. */
  living: number[] = [];
  private elapsed = 0;
  /** Enemies spawned by each group of the wave. */
  private spawned: number[] = [];

  /** A wave starts. */
  onWaveStart?(info: WaveInfo): void;
  /** A wave is over. */
  onWaveEnd?(info: WaveInfo): void;
  /** The last wave is over. */
  onDone?(): void;

  private get set(): WaveSet {
    const set = (this.constructor as typeof WaveSpawner).waves;
    if (!set) throw new Error(`${this.objectName} needs \`static waves = defineWaves({ … })\`.`);
    return set;
  }

  /** The wave in progress, or the next one during a rest. */
  get wave(): WaveInfo {
    const { number, index, round } = this;
    return { number, index, round, name: this.set.waves[index]?.name };
  }

  /** Enemies of this wave still there or still to come. */
  get remaining(): number {
    if (this.phase !== 'wave') return this.living.length;
    const { groups } = this.set.waves[this.index]!;
    return groups.reduce(
      (sum, group, i) => sum + this.countOf(group) - (this.spawned[i] ?? 0),
      this.living.length,
    );
  }

  /** Starts the first wave, after `delay` ms. */
  start(delay = 0): void {
    if (this.phase !== 'idle') return;
    this.phase = 'rest';
    this.restLeft = delay;
  }

  /** Ends the rest before the next wave now. */
  skipRest(): void {
    if (this.phase === 'rest') this.restLeft = 0;
  }

  override update(): void {
    if (this.phase === 'idle' && this.autoStart) this.start();
    if (this.phase === 'idle' || this.phase === 'done') return;
    const ms = this.game.time.dt * 1000;
    this.living = this.living.filter((id) => {
      const enemy = this.scene.byId(id);
      return !!enemy?.alive && !enemy.behavior(Fighter)?.defeated;
    });
    if (this.phase === 'rest') {
      this.restLeft = countdown(this.restLeft, ms);
      if (this.restLeft > 0) return;
      this.begin();
    } else this.elapsed += ms;
    const wave = this.set.waves[this.index];
    // A hot reload can shorten the list.
    if (!wave) return this.next();
    const all = this.release(wave);
    const { until = 'cleared' } = wave;
    const over =
      until === 'cleared' ? all && this.living.length === 0 : reached(this.elapsed, until);
    if (!over) return;
    this.onWaveEnd?.(this.wave);
    this.scene.events.emit('wave-end', this.wave);
    this.restLeft = wave.rest ?? 1000;
    this.next();
  }

  private begin(): void {
    this.phase = 'wave';
    this.number++;
    this.elapsed = 0;
    this.spawned = this.set.waves[this.index]?.groups.map(() => 0) ?? [];
    this.onWaveStart?.(this.wave);
    this.scene.events.emit('wave-start', this.wave);
  }

  private next(): void {
    const { waves, endless } = this.set;
    this.phase = 'rest';
    this.index++;
    if (this.index < waves.length) return;
    if (endless) {
      this.index = endless.from ?? 0;
      this.round++;
      return;
    }
    this.index = waves.length - 1;
    this.phase = 'done';
    this.onDone?.();
    this.scene.events.emit('waves-done', {});
  }

  private countOf(group: WaveGroup): number {
    let count = group.count ?? 1;
    const growth = this.set.endless?.growth ?? 1.25;
    for (let i = 0; i < this.round; i++) count *= growth;
    return Math.ceil(count - 1e-9);
  }

  /** Spawns those whose time has come. Returns `true` once everyone is there. */
  private release(wave: Wave): boolean {
    let all = true;
    wave.groups.forEach((group, i) => {
      const count = this.countOf(group);
      const { delay = 0, every = 0 } = group;
      let done = this.spawned[i] ?? 0;
      while (
        done < count &&
        reached(this.elapsed, delay + every * done) &&
        this.living.length < (wave.max ?? Infinity)
      ) {
        this.living.push(this.spawnOne(group, done).id);
        done++;
      }
      this.spawned[i] = done;
      if (done < count) all = false;
    });
    return all;
  }

  private spawnOne(group: WaveGroup, n: number): GameObject {
    const names = [group.at].flat() as string[];
    const place = this.set.places[names[n % names.length]!]!;
    const { random } = this.scene;
    let at: Point;
    if (isList(place)) at = place[Math.floor(n / names.length) % place.length]!;
    else if ('width' in place)
      at = {
        x: random.float(place.x, place.x + place.width),
        y: random.float(place.y, place.y + place.height),
      };
    else at = place;
    const props = { ...group.props, x: at.x, y: at.y };
    return this.scene.spawn(group.spawn as ObjectName, props);
  }
}

function isList(place: SpawnPlace): place is readonly Point[] {
  return Array.isArray(place);
}

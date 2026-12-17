// PRO-01, PRO-04: where the time of a frame goes. Part of `@blacklight/core/debug`: the engine has no
// hook for it. While it runs the profiler wraps the methods it times, and puts them back when it
// stops, so a release build contains nothing of it and a game that is not profiled pays nothing.
import {
  UPDATE_PRIORITY,
  type Container as PixiContainer,
  type Filter,
  type RenderOptions,
  type Ticker,
} from 'pixi.js';
import { AudioManager } from './audio';
import type { AnyBehavior } from './behaviors/behavior';
import { Camera } from './camera';
import { CollisionWorld } from './collision/world';
import type { Game } from './game';
import { InputManager } from './input/input';
import { GameObject } from './objects/game-object';
import { CHUNK_ROW, TilemapLayer } from './objects/tilemap';
import { Scene } from './scene';
import { Timers } from './timers';
import { Tweens } from './tween';

/** What a {@link ProfileEntry} measures. */
export type ProfileKind = 'scene' | 'object' | 'behavior' | 'effect' | 'render' | 'engine';

/** One thing that takes time: a scene, a class of objects, a behavior, a filter, a render pass… */
export interface ProfileEntry {
  /** Small number, the same during one session. Compare two sessions by kind, name and scene. */
  id: number;
  /** What it is. */
  kind: ProfileKind;
  /**
   * Scene name, class name (`Hero`), behavior name (`platformer`), filter class, render pass
   * (`screen`, `camera 1`, `texture`) or part of the engine (`collisions`, `tweens`, `timers`,
   * `cameras`, `display`, `input`, `audio`, `other`).
   */
  name: string;
  /** Scene it ran in, when known. */
  scene?: string;
  /** Project path to open (`objects/hero/hero.object.ts`); absent for the engine's own code. */
  source?: string;
}

/** An entry with its averages, see `summary()`. */
export interface ProfileSummary extends ProfileEntry {
  /** Own milliseconds per frame. */
  ms: number;
  /** Calls per frame. */
  calls: number;
}

/** One displayed frame. */
export interface ProfileFrame {
  /** Grows by 1. */
  index: number;
  /** Milliseconds since the profiler started. */
  at: number;
  /** Milliseconds since the frame before. */
  interval: number;
  /** Milliseconds of work on the main thread: the sum of `times`. */
  work: number;
  /** Fixed steps that ran in it: 0 when paused, 2 or more when the game catches up. */
  steps: number;
  /** Living objects in all scenes. */
  objects: number;
  /** Objects with `cullable` that no camera showed. */
  culled: number;
  /** WebGL draw calls. */
  drawCalls: number;
  /** Entry id, own milliseconds (without the entries it called) and number of calls. */
  times: [id: number, ms: number, calls: number][];
}

/** A mistake the profiler recognizes, while it lasts. */
export interface ProfileWarning {
  /** Which mistake. */
  code: 'too-many-lights' | 'tilemap-redrawn' | 'objects-never-destroyed';
  /** What happens. */
  message: string;
  /** What to do about it. */
  fix: string;
  /** Scene where it happens. */
  scene?: string;
  /** Project path to open. */
  source?: string;
  /** Index of the frame where it was first seen. */
  since: number;
}

/** State of the profiler. */
export interface ProfileInfo {
  /** Changes each time the profiler starts from nothing. */
  session: string;
  /** Whether frames are being recorded. */
  running: boolean;
  /** Name of the game. */
  game: string;
  /** Milliseconds of one fixed step. */
  step: number;
}

/** What {@link Profiler.read} returns. */
export interface ProfileData extends ProfileInfo {
  /** Every entry of the session. */
  entries: ProfileEntry[];
  /** The frames asked for, oldest first. */
  frames: ProfileFrame[];
  /** Frames asked for that are not kept any more. */
  dropped: number;
  /** Mistakes seen now. */
  warnings: ProfileWarning[];
}

type AnyFunction = (this: unknown, ...args: never[]) => unknown;
type Methods = Record<string, AnyFunction | undefined>;

/** Symbol under which `@blacklight/lights` leaves the lighting of a scene. */
const LIGHTING = Symbol.for('blacklight.lighting');

interface LightingLike {
  stats: { lights: number; skipped?: number };
  level: string;
}

/** A warning about every frame needs it in this many frames out of {@link CHECK_FRAMES}. */
const MOST_FRAMES = 45;
const CHECK_FRAMES = 60;
/** Counts of objects are compared over this many seconds. */
const GROWTH_SECONDS = 10;
/** Fewer new objects than this in that time is a game filling up, not a leak. */
const GROWTH_MIN = 30;

/** Objects of one class in one scene. */
interface Population {
  scene: Scene<never>;
  type: typeof GameObject;
  /** Living objects, once per second. */
  counts: number[];
  destroyed: number[];
}

/**
 * Measures how long each part of a game takes, frame by frame, and recognizes common mistakes.
 * Times are those of the main thread; the graphics card is not measured. Get one with
 * {@link startProfiler}.
 *
 * @example
 * ```ts
 * import { startProfiler } from '@blacklight/core/debug';
 *
 * const profiler = startProfiler(game);
 * setTimeout(() => {
 *   profiler.stop();
 *   console.table(profiler.summary().slice(0, 10));
 * }, 5000);
 * ```
 */
export class Profiler {
  private readonly session = Math.random().toString(36).slice(2, 10);
  private readonly entries: ProfileEntry[] = [];
  private readonly ids = new Map<string, number>();
  private frames: ProfileFrame[] = [];
  private nextFrame = 0;
  private readonly startedAt = performance.now();
  private undo: (() => void)[] = [];
  private readonly wrapped = new WeakMap<object, Set<string>>();
  /** Classes whose own methods are wrapped. */
  private readonly watched = new WeakSet<object>();
  private readonly objectIds = new WeakMap<object, Map<unknown, number>>();
  // The frame in progress. Own time of each entry, by id.
  private self: number[] = [];
  private calls: number[] = [];
  private readonly stack: number[] = [];
  private since = 0;
  private open = false;
  private steps = 0;
  private drawCalls = 0;
  // Warnings.
  private readonly warnings = new Map<string, ProfileWarning>();
  private readonly redrawn = new Set<TilemapLayer>();
  private readonly redrawFrames = new Map<TilemapLayer, number>();
  private readonly lightFrames = new Map<Scene<never>, number>();
  private readonly populations = new Map<string, Population>();
  private readonly destroyed = new Map<string, number>();
  private secondAt = 0;

  /** @internal Use {@link startProfiler}. */
  constructor(
    private readonly game: Game,
    /** Most frames kept; the oldest are forgotten first. */
    readonly capacity = 600,
  ) {
    this.install();
  }

  /** Whether frames are being recorded. */
  get running(): boolean {
    return this.undo.length > 0;
  }

  /** State of the profiler. */
  get info(): ProfileInfo {
    const { session, running, game } = this;
    return { session, running, game: game.config.name, step: game.time.dt * 1000 };
  }

  /** Stops recording and leaves the engine as it was. The frames can still be read. */
  stop(): void {
    for (const undo of this.undo.reverse()) undo();
    this.undo = [];
    this.open = false;
  }

  /** The frames after number `since`, with everything needed to show them. */
  read(since = -1): ProfileData {
    const first = this.frames[0]?.index ?? this.nextFrame;
    return {
      ...this.info,
      entries: this.entries,
      frames: this.frames.filter((f) => f.index > since),
      dropped: Math.max(0, first - Math.max(0, since + 1)),
      warnings: [...this.warnings.values()],
    };
  }

  /** Average own time per frame of every entry over the kept frames, the longest first. */
  summary(): ProfileSummary[] {
    const sums = this.entries.map((entry) => ({ ...entry, ms: 0, calls: 0 }));
    for (const { times } of this.frames)
      for (const [id, ms, calls] of times) {
        sums[id]!.ms += ms / this.frames.length;
        sums[id]!.calls += calls / this.frames.length;
      }
    return sums.sort((a, b) => b.ms - a.ms);
  }

  // Timing.

  private id(kind: ProfileKind, name: string, scene?: string, source?: string): number {
    const key = `${kind}\n${name}\n${scene ?? ''}`;
    let id = this.ids.get(key);
    if (id === undefined) {
      id = this.entries.length;
      this.ids.set(key, id);
      this.entries.push({ id, kind, name, scene, source });
    }
    return id;
  }

  private enter(id: number): void {
    const now = performance.now();
    const current = this.stack.at(-1);
    if (current !== undefined) this.self[current] = (this.self[current] ?? 0) + now - this.since;
    this.stack.push(id);
    this.calls[id] = (this.calls[id] ?? 0) + 1;
    this.since = now;
  }

  private leave(): void {
    const now = performance.now();
    const id = this.stack.pop()!;
    this.self[id] = (this.self[id] ?? 0) + now - this.since;
    this.since = now;
  }

  /**
   * Times `target[name]` until the profiler stops. `entry` tells under which name, or `undefined`
   * to count the call as part of what called it.
   */
  private wrap(
    target: object,
    name: string,
    entry: (self: never, args: never[]) => number | undefined,
  ): void {
    const done = this.wrapped.get(target) ?? new Set();
    this.wrapped.set(target, done);
    if (done.has(name)) return;
    done.add(name);
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const profiler = this;
    this.replace(
      target,
      name,
      (original) =>
        function (this: unknown, ...args) {
          const id = profiler.open ? entry(this as never, args) : undefined;
          if (id === undefined) return original.apply(this, args);
          profiler.enter(id);
          try {
            return original.apply(this, args);
          } finally {
            profiler.leave();
          }
        },
    );
  }

  private replace(
    target: object,
    name: string,
    make: (original: AnyFunction) => AnyFunction,
  ): void {
    const methods = target as Methods;
    const original = methods[name];
    if (typeof original !== 'function') return;
    const own = Object.getOwnPropertyDescriptor(target, name);
    const value = make(original);
    // Not enumerable: a wrapped method never shows up in a snapshot or a hot reload.
    Object.defineProperty(target, name, {
      value,
      configurable: true,
      writable: true,
      enumerable: false,
    });
    this.undo.push(() => {
      // Hot reload may have put a newer method there.
      if (methods[name] !== value) return;
      if (own) Object.defineProperty(target, name, own);
      else delete methods[name];
    });
  }

  private wrapOwner(object: object, name: string, entry: Parameters<Profiler['wrap']>[2]): void {
    // A method given to one instance is data of the game: it is left alone.
    if (Object.hasOwn(object, name)) return;
    let at = Object.getPrototypeOf(object) as object | null;
    while (at && !Object.hasOwn(at, name)) at = Object.getPrototypeOf(at) as object | null;
    if (at && at !== GameObject.prototype) this.wrap(at, name, entry);
  }

  private install(): void {
    const { game } = this;
    const { renderer, ticker } = game.app;
    const engine = (name: string) => {
      const id = this.id('engine', name);
      return () => id;
    };
    const other = this.id('engine', 'other');
    const start = () => {
      this.open = true;
      this.stack.length = 0;
      this.enter(other);
    };
    const end = (t: Ticker) => {
      if (!this.open) return;
      this.leave();
      this.open = false;
      this.record(t.elapsedMS);
    };
    ticker.add(start, undefined, UPDATE_PRIORITY.INTERACTION + 1);
    ticker.add(end, undefined, UPDATE_PRIORITY.UTILITY - 1);
    this.undo.push(
      () => ticker.remove(start),
      () => ticker.remove(end),
      game.on('step', () => this.steps++),
    );

    const display = engine('display');
    this.wrap(Scene.prototype, 'step', (scene: Scene<never>) => {
      for (const object of scene.objects) this.watchObject(object);
      return this.sceneId(scene);
    });
    this.wrap(Scene.prototype, 'draw', (scene: Scene<never>) => {
      this.wrapOwner(scene, 'render', (s: Scene<never>) => this.sceneId(s));
      return display();
    });
    this.wrap(Scene.prototype, 'cull', display);
    this.wrap(GameObject.prototype, 'step', (object: GameObject) => {
      for (const behavior of object.behaviors) this.watchBehavior(behavior);
      return this.objectId(object);
    });
    this.wrap(CollisionWorld.prototype, 'step', engine('collisions'));
    this.wrap(Tweens.prototype, 'step', engine('tweens'));
    this.wrap(Camera.prototype, 'step', engine('cameras'));
    this.wrap(InputManager.prototype, 'update', engine('input'));
    this.wrap(AudioManager.prototype, 'updateListener', engine('audio'));
    const timers = engine('timers');
    this.wrap(Timers.prototype, 'advance', () =>
      // The timers of an object are part of the object.
      this.entries[this.stack.at(-1)!]?.kind === 'scene' ? timers() : undefined,
    );
    this.wrap(renderer, 'render', (_: never, args) => this.id('render', this.passName(args[0])));
    if ('filter' in renderer)
      this.replace(renderer.filter as object, 'push', (push) => {
        // eslint-disable-next-line @typescript-eslint/no-this-alias
        const profiler = this;
        return function (this: unknown, ...args) {
          const [instruction] = args as { filterEffect?: { filters?: Filter[] } }[];
          for (const filter of instruction?.filterEffect?.filters ?? [])
            profiler.wrapOwner(filter, 'apply', (f: Filter) =>
              profiler.id('effect', f.constructor.name),
            );
          return push.apply(this, args);
        };
      });
    if ('gl' in renderer)
      for (const name of [
        'drawElements',
        'drawArrays',
        'drawElementsInstanced',
        'drawArraysInstanced',
      ])
        this.replace(renderer.gl as object, name, (draw) => {
          // eslint-disable-next-line @typescript-eslint/no-this-alias
          const profiler = this;
          return function (this: unknown, ...args) {
            profiler.drawCalls++;
            return draw.apply(this, args);
          };
        });

    this.countRedraws();
    const destroyed = this.destroyed;
    const keyOf = (object: GameObject) => this.populationKey(object.scene, object);
    this.replace(
      GameObject.prototype,
      'destroy',
      (destroy) =>
        function (this: unknown, ...args) {
          const object = this as GameObject;
          if (object.alive && object.scene) {
            const key = keyOf(object);
            destroyed.set(key, (destroyed.get(key) ?? 0) + 1);
          }
          return destroy.apply(this, args);
        },
    );
  }

  private passName(options: RenderOptions | PixiContainer | undefined): string {
    const { container, target } = (options ?? {}) as Partial<RenderOptions>;
    if (!target || container === this.game.app.stage) return 'screen';
    for (const scene of this.scenes()) {
      const { split } = scene as unknown as { split: { texture: unknown }[] };
      const camera = split.findIndex((s) => s.texture === target);
      if (camera >= 0) return `camera ${camera + 1}`;
    }
    return 'texture';
  }

  private sceneId(scene: Scene<never>): number {
    return this.id('scene', scene.name, scene.name, sceneFile(scene));
  }

  private objectId(object: GameObject): number {
    // Asked for every object of every step: no string is put together for it.
    const { scene } = object;
    let ids = this.objectIds.get(scene);
    if (!ids) this.objectIds.set(scene, (ids = new Map()));
    let id = ids.get(object.constructor);
    if (id === undefined) {
      id = this.id('object', nameOf(object), scene.name, fileOf(object));
      ids.set(object.constructor, id);
    }
    return id;
  }

  /** Code of an object that the engine calls outside its step counts as the object's. */
  private watchObject(object: GameObject): void {
    if (this.watched.has(object.constructor)) return;
    this.watched.add(object.constructor);
    const own = (o: GameObject) => this.objectId(o);
    for (const name of ['onCollide', 'onCollideEnd', 'onLeave'])
      if ((object as unknown as Methods)[name]) this.wrapOwner(object, name, own);
  }

  private watchBehavior(behavior: AnyBehavior): void {
    if (this.watched.has(behavior.constructor)) return;
    this.watched.add(behavior.constructor);
    this.wrapOwner(behavior, 'update', (b: AnyBehavior & { object?: GameObject }) =>
      this.id('behavior', b.name, b.object?.scene?.name),
    );
  }

  // Frames.

  private *scenes(): Generator<Scene<never>> {
    const { scene, overlays } = this.game as unknown as {
      scene?: Scene<never>;
      overlays: { scene: Scene<never> }[];
    };
    const list = [...(scene ? [scene] : []), ...overlays.map((o) => o.scene)];
    for (const one of list) {
      yield one;
      list.push(...(one as unknown as { hosted: Scene<never>[] }).hosted);
    }
  }

  private record(interval: number): void {
    const times: ProfileFrame['times'] = [];
    let work = 0;
    this.calls.forEach((calls, id) => {
      if (!calls) return;
      const ms = this.self[id] ?? 0;
      work += ms;
      times.push([id, ms, calls]);
    });
    let objects = 0;
    let culled = 0;
    for (const scene of this.scenes()) {
      objects += scene.objects.length;
      culled += scene.culled;
    }
    const index = this.nextFrame++;
    const at = performance.now() - this.startedAt;
    const { steps, drawCalls } = this;
    this.frames.push({ index, at, interval, work, steps, objects, culled, drawCalls, times });
    // In blocks: removing the first of a long list for every frame would cost more than the rest.
    if (this.frames.length > this.capacity * 1.25) this.frames = this.frames.slice(-this.capacity);
    this.self = [];
    this.calls = [];
    this.steps = this.drawCalls = 0;
    this.check(index, at);
  }

  // Warnings.

  private warn(key: string, on: boolean, make: () => Omit<ProfileWarning, 'since'>): void {
    if (!on) this.warnings.delete(key);
    else {
      const since = this.warnings.get(key)?.since ?? this.nextFrame - 1;
      this.warnings.set(key, { ...make(), since });
    }
  }

  private countRedraws(): void {
    const { redrawn } = this;
    const count =
      (again: (layer: TilemapLayer, args: never[]) => boolean) => (original: AnyFunction) =>
        function (this: unknown, ...args: never[]) {
          if (again(this as TilemapLayer, args)) redrawn.add(this as TilemapLayer);
          return original.apply(this, args);
        };
    const inside = (layer: TilemapLayer) =>
      layer as unknown as { chunks: Map<number, unknown>; data?: unknown };
    this.replace(
      TilemapLayer.prototype,
      'buildChunk',
      count((layer, [x, y]) => inside(layer).chunks.has(y! * CHUNK_ROW + x!)),
    );
    this.replace(
      TilemapLayer.prototype,
      'load',
      count((layer) => inside(layer).data !== undefined),
    );
  }

  private check(index: number, at: number): void {
    for (const layer of this.redrawn)
      this.redrawFrames.set(layer, (this.redrawFrames.get(layer) ?? 0) + 1);
    this.redrawn.clear();
    const scenes = [...this.scenes()];
    for (const scene of scenes) {
      const lights = (scene as unknown as Record<symbol, LightingLike | undefined>)[LIGHTING];
      if (lights?.stats.skipped)
        this.lightFrames.set(scene, (this.lightFrames.get(scene) ?? 0) + 1);
    }
    if (index % CHECK_FRAMES === CHECK_FRAMES - 1) {
      this.checkMaps();
      this.checkLights(scenes);
    }
    if (at - this.secondAt >= 1000) {
      this.secondAt = at;
      this.checkPopulations(scenes);
    }
  }

  private checkMaps(): void {
    for (const key of [...this.warnings.keys()])
      if (key.startsWith('map')) this.warnings.delete(key);
    for (const [layer, frames] of this.redrawFrames) {
      if (frames < MOST_FRAMES || !layer.alive) continue;
      const scene = layer.scene;
      const name = layer.label && layer.label !== 'TilemapLayer' ? ` "${layer.label}"` : '';
      this.warn(`map ${scene.name} ${layer.id}`, true, () => ({
        code: 'tilemap-redrawn',
        message: `The tile map${name} (object ${layer.id}) of scene "${scene.name}" is drawn again in ${frames} of the last ${CHECK_FRAMES} frames: its tiles or heights change each time.`,
        fix: 'Change tiles when something happens, not in update(). For water or lava that moves, use animated tiles (`tileset.animated`); for things that move, spawn objects.',
        scene: scene.name,
        source: fileOf(layer) ?? sceneFile(scene),
      }));
    }
    this.redrawFrames.clear();
  }

  private checkLights(scenes: Scene<never>[]): void {
    for (const key of [...this.warnings.keys()])
      if (key.startsWith('lights')) this.warnings.delete(key);
    for (const scene of scenes) {
      const lights = (scene as unknown as Record<symbol, LightingLike | undefined>)[LIGHTING];
      if (!lights || (this.lightFrames.get(scene) ?? 0) < MOST_FRAMES) continue;
      const { skipped = 0, lights: drawn } = lights.stats;
      this.warn(`lights ${scene.name}`, true, () => ({
        code: 'too-many-lights',
        message: `Scene "${scene.name}" has ${drawn + skipped} lights in view and quality "${lights.level}" draws ${drawn}: the others are left out.`,
        fix: 'Give lights a smaller `radius`, turn off those that do not matter, or set `priority` on those that must stay. `maxLights` in the options of lighting raises the limit, at the cost of time on the graphics card.',
        scene: scene.name,
        source: sceneFile(scene),
      }));
    }
    this.lightFrames.clear();
  }

  private populationKey(scene: Scene<never>, object: GameObject): string {
    return `${scene.name}\n${nameOf(object)}`;
  }

  /** Once per second. A class that only grows for {@link GROWTH_SECONDS} is never destroyed. */
  private checkPopulations(scenes: Scene<never>[]): void {
    const counts = new Map<string, { scene: Scene<never>; object: GameObject; count: number }>();
    for (const scene of scenes)
      for (const object of scene.objects) {
        const key = this.populationKey(scene, object);
        const entry = counts.get(key);
        if (entry) entry.count++;
        else counts.set(key, { scene, object, count: 1 });
      }
    for (const [key, population] of this.populations)
      // Gone, or the same scene started again: nothing to compare with.
      if (counts.get(key)?.scene !== population.scene) {
        this.populations.delete(key);
        this.warnings.delete(`growth ${key}`);
      }
    for (const [key, { scene, object, count }] of counts) {
      const type = object.constructor as typeof GameObject;
      const population = this.populations.get(key) ?? { scene, type, counts: [], destroyed: [] };
      this.populations.set(key, population);
      population.counts.push(count);
      population.destroyed.push(this.destroyed.get(key) ?? 0);
      if (population.counts.length > GROWTH_SECONDS + 1) {
        population.counts.shift();
        population.destroyed.shift();
      }
      const list = population.counts;
      const grown = count - list[0]!;
      const gone = population.destroyed.slice(1).reduce((sum, n) => sum + n, 0);
      const rising = list.filter((n, i) => i > 0 && n > list[i - 1]!).length;
      const leak =
        list.length > GROWTH_SECONDS &&
        grown >= GROWTH_MIN &&
        rising >= GROWTH_SECONDS * 0.8 &&
        gone <= grown * 0.1;
      const name = nameOf(object);
      this.warn(`growth ${key}`, leak, () => ({
        code: 'objects-never-destroyed',
        message: `Scene "${scene.name}" spawned ${grown + gone} ${name} objects in ${GROWTH_SECONDS} seconds and destroyed ${gone}: ${count} are alive.`,
        fix: `Destroy a ${name} when it is done: \`this.destroy()\` after a hit or a delay (\`this.after(2000, () => this.destroy())\`), or \`onLeave() { this.destroy(); }\` when it leaves the world (the scene needs a \`static size\`).`,
        scene: scene.name,
        source: fileOf(object) ?? sceneFile(scene),
      }));
    }
    this.destroyed.clear();
  }
}

function nameOf(object: GameObject): string {
  return (object.constructor as typeof GameObject).objectName ?? object.constructor.name;
}

function fileOf(object: GameObject): string | undefined {
  const path = (object.constructor as typeof GameObject).objectPath;
  return path ? `${path}/${path.slice(path.lastIndexOf('/') + 1)}.object.ts` : undefined;
}

function sceneFile(scene: Scene<never>): string {
  return `scenes/${scene.name}/${scene.name}.scene.ts`;
}

const profilers = new WeakMap<Game, Profiler>();

/**
 * Starts measuring a game, or returns the profiler that already does. Development only: import it
 * behind `import.meta.env.DEV`.
 *
 * @example
 * ```ts
 * import { startProfiler } from '@blacklight/core/debug';
 *
 * const profiler = startProfiler(game, { capacity: 300 });
 * ```
 */
export function startProfiler(game: Game, options: { capacity?: number } = {}): Profiler {
  const running = profilers.get(game);
  if (running?.running) return running;
  const profiler = new Profiler(game, options.capacity);
  profilers.set(game, profiler);
  return profiler;
}

/** @internal `profile.start`, `profile.read` and `profile.stop` of the debug channel. */
export function profileMethods(game: Game): Record<string, (params: never) => unknown> {
  return {
    'profile.start': ({ capacity }: { capacity?: number }) =>
      startProfiler(game, { capacity }).info,
    'profile.read': ({ since }: { since?: number }): ProfileData => {
      const profiler = profilers.get(game);
      if (!profiler)
        throw new Error('The profiler has not been started: call `profile.start` first.');
      return profiler.read(since);
    },
    'profile.stop': () => {
      profilers.get(game)?.stop();
      return { running: false };
    },
  };
}

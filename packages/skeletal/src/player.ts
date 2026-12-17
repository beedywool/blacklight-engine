import type { SkeletonAnimation } from './format';
import { copyPose, list, mixPose, samplePose, type Pose } from './pose';
import type { Skeleton } from './skeleton';

/** An animation playing, or fading in over the one before it. */
interface Entry {
  /** Name, or `null` when a layer fades out. */
  name: string | null;
  /** Moment of the animation, in ms. */
  time: number;
  speed: number;
  /** Length of the fade in, in ms. */
  blend: number;
  /** Time since it started fading in, in ms. */
  faded: number;
  ended: boolean;
  /** Nothing played yet: events at 0 are still to fire. */
  fresh: boolean;
}

interface Layer {
  entries: Entry[];
  queue: string[];
}

/** What the player tells its owner. */
export interface PlayerHooks {
  /** An event of the file. */
  event(event: string, animation: string, time: number): void;
  /** An animation that does not loop has ended. */
  end(animation: string): void;
}

/** State of the player, as plain data. */
export type PlayerState = [number, { entries: Entry[]; queue: string[] }][];

// 60 steps of 1/60 s are not exactly a second.
const EPSILON = 1e-3;

/** Plays animations on layers and blends them. Has no display: used by the game and the editor. */
export class SkeletonPlayer {
  /** Stops the time of every layer. */
  paused = false;
  private readonly layers = new Map<number, Layer>();

  constructor(
    private readonly skeleton: Skeleton,
    private readonly hooks: PlayerHooks,
    private readonly scratch: { base: Pose; target: Pose },
  ) {}

  /** Entry on top of a layer. */
  current(layer = 0): Entry | undefined {
    return this.layers.get(layer)?.entries.at(-1);
  }

  find(name: string): SkeletonAnimation {
    const animations = this.skeleton.file.animations ?? {};
    const found = animations[name];
    if (!found)
      throw new Error(
        `The skeleton has no animation "${name}". It has: ${list(Object.keys(animations))}.`,
      );
    return found;
  }

  play(
    name: string,
    options: { restart?: boolean; speed?: number; blend: number; layer?: number },
  ): void {
    this.find(name);
    const layer = this.layer(options.layer ?? 0);
    layer.queue = [];
    const now = layer.entries.at(-1);
    if (now?.name === name && !options.restart) {
      if (options.speed !== undefined) now.speed = checkSpeed(options.speed);
      return;
    }
    this.start(layer, name, options.blend, checkSpeed(options.speed ?? 1));
  }

  stop(layer: number, blend: number): void {
    const playing = this.layers.get(layer);
    if (!playing?.entries.length) return;
    playing.queue = [];
    if (playing.entries.at(-1)!.name !== null) this.start(playing, null, blend, 1);
  }

  queue(name: string, layer: number, blend: number): void {
    this.find(name);
    const playing = this.layer(layer);
    const now = playing.entries.at(-1);
    if (!now || now.name === null || (now.ended && playing.queue.length === 0))
      this.start(playing, name, blend, 1);
    else playing.queue.push(name);
  }

  private layer(index: number): Layer {
    let layer = this.layers.get(index);
    if (!layer) {
      this.layers.set(index, (layer = { entries: [], queue: [] }));
      // Higher layers go over lower ones, whatever the order they were first used in.
      const sorted = [...this.layers].sort(([a], [b]) => a - b);
      this.layers.clear();
      for (const [key, value] of sorted) this.layers.set(key, value);
    }
    return layer;
  }

  private start(layer: Layer, name: string | null, blend: number, speed: number): void {
    // The first animation has nothing to come from: a character never fades in from its rest pose.
    const first = layer.entries.length === 0 && this.layers.get(0) === layer;
    const entry = { name, time: 0, speed, blend, faded: 0, ended: false, fresh: true };
    if (first || blend <= 0) {
      layer.entries = [];
      entry.blend = 0;
    }
    layer.entries.push(entry);
  }

  /** Goes `ms` further, and tells what was passed. */
  advance(ms: number, blendOf: (name: string) => number): void {
    if (this.paused) return;
    for (const [index, layer] of [...this.layers]) {
      const top = layer.entries.at(-1);
      for (const entry of [...layer.entries]) this.step(layer, entry, entry === top, ms, blendOf);
      const done = layer.entries.findLastIndex((e) => e.faded >= e.blend - EPSILON);
      if (done > 0) layer.entries.splice(0, done);
      if (layer.entries.length === 1 && done >= 0 && layer.entries[0]!.name === null)
        this.layers.delete(index);
    }
  }

  private step(
    layer: Layer,
    entry: Entry,
    top: boolean,
    ms: number,
    blendOf: (name: string) => number,
  ): void {
    // The first step shows the beginning of the animation, like a sprite shows its first frame.
    const move = entry.fresh ? 0 : ms;
    if (!entry.fresh) entry.faded += ms;
    const from = entry.fresh ? -1 : entry.time;
    entry.fresh = false;
    if (entry.name === null || entry.ended) return;
    const { name } = entry;
    const animation = this.find(name);
    const { duration } = animation;
    const loop = animation.loop !== false && duration > 0;
    let time = entry.time + move * entry.speed;
    const passed: { name: string; at: number }[] = [];
    const pass = (after: number, until: number) => {
      for (const event of animation.events ?? [])
        if (event.at > after + EPSILON && event.at <= until + EPSILON) passed.push(event);
    };
    let turns = 0;
    let start = from;
    while (loop && time >= duration - EPSILON) {
      pass(start, duration);
      time = Math.max(0, time - duration);
      start = -1;
      // A very short loop at a high speed goes around many times in a step: its events fire once.
      if (++turns > 1) time %= duration;
    }
    const ended = !loop && time >= duration - EPSILON;
    if (ended) time = duration;
    pass(start, time);
    entry.time = time;
    // What fades out keeps moving in silence.
    if (!top) return;
    for (const event of passed) this.hooks.event(event.name, name, event.at);
    if (layer.entries.at(-1) !== entry) return;
    if (ended) {
      entry.ended = true;
      this.hooks.end(name);
      if (layer.entries.at(-1) !== entry) return;
    }
    if (!ended && turns === 0) return;
    const next = layer.queue.shift() ?? (ended ? animation.next : undefined);
    if (next !== undefined) this.start(layer, next, blendOf(next), 1);
  }

  /** Puts what plays over `pose`, which is at rest. */
  apply(pose: Pose): void {
    const { base, target } = this.scratch;
    for (const layer of this.layers.values()) {
      copyPose(pose, base);
      for (const entry of layer.entries) {
        copyPose(base, target);
        if (entry.name !== null)
          samplePose(this.skeleton, this.find(entry.name), entry.time, target);
        const share = entry.blend > 0 ? Math.min(1, entry.faded / entry.blend) : 1;
        // Eased: a fade that starts and stops at full speed shows.
        mixPose(pose, target, share * share * (3 - 2 * share));
      }
    }
  }

  save(): PlayerState {
    return [...this.layers].map(([index, { entries, queue }]) => [
      index,
      { entries: entries.map((e) => ({ ...e })), queue: [...queue] },
    ]);
  }

  load(state: PlayerState): void {
    this.layers.clear();
    for (const [index, { entries, queue }] of state)
      this.layers.set(index, {
        // An animation may be gone after the file was changed.
        entries: entries
          .filter((e) => e.name === null || this.skeleton.file.animations?.[e.name])
          .map((e) => ({ ...e })),
        queue: [...queue],
      });
  }
}

function checkSpeed(speed: number): number {
  if (!(speed >= 0))
    throw new Error(`An animation cannot play at speed ${speed}: give 0 (stopped) or more.`);
  return speed;
}

import type { Unsubscribe } from './events';
import { TIME_EPSILON_MS } from './time-epsilon';

/** Opaque timer state from {@link Timers.capture}. */
export interface TimersState {
  readonly now: number;
  readonly timers: readonly (readonly [Timer, number])[];
}

/** Options of `after()`. */
export interface TimerOptions {
  /**
   * Online: nothing in the scene's state tells when this timer ends, so a late spectator could not
   * start it again. The match is handed to one once it has fired. Keep such timers short (see
   * `RollbackGame.canSync` in `@blacklight/net`). @defaultValue `false`
   */
  holdsSync?: boolean;
}

interface Timer {
  id: number;
  /** Game time (ms) when it fires next. */
  at: number;
  /** Repeat interval in ms, 0 for one-shot. */
  every: number;
  callback: () => void;
  holdsSync: boolean;
}

/**
 * Timers counted in game time: they advance with the fixed step, pause with the game and replay
 * identically. Scenes and game objects own one; their timers stop when they are destroyed.
 *
 * @example
 * ```ts
 * this.after(500, () => this.flash());
 * const stop = this.every(1000, () => this.score++);
 * ```
 */
export class Timers {
  /** Game time in milliseconds since this timer list started. */
  now = 0;
  private list: Timer[] = [];
  private nextId = 1;

  /** Calls `callback` once after `ms` milliseconds of game time. */
  after(ms: number, callback: () => void, options: TimerOptions = {}): Unsubscribe {
    return this.add(ms, 0, callback, options.holdsSync);
  }

  /** Calls `callback` every `ms` milliseconds of game time. */
  every(ms: number, callback: () => void): Unsubscribe {
    if (!(ms > 0)) throw new RangeError(`every() needs a positive interval, got ${ms}`);
    return this.add(ms, ms, callback);
  }

  /** Advances by `ms` and fires the timers that are due, in order. */
  advance(ms: number): void {
    this.now += ms;
    // The epsilon absorbs float drift: six steps of 1000 / 60 ms make 99.999… ms, not 100.
    const until = this.now + TIME_EPSILON_MS;
    for (;;) {
      let due: Timer | undefined;
      for (const timer of this.list)
        if (timer.at <= until && (!due || timer.at < due.at)) due = timer;
      if (!due) return;
      if (due.every > 0) due.at += due.every;
      else this.list = this.list.filter((timer) => timer !== due);
      due.callback();
    }
  }

  /**
   * Moves the timers of a scene just created to game time `now` (ms), without calling them: a
   * repeating timer keeps the rhythm it would have had, a one-shot timer already due is dropped.
   *
   * @example
   * ```ts
   * timers.every(1000, tick);
   * timers.skipTo(2500); // next tick at 3000
   * ```
   */
  skipTo(now: number): void {
    this.now = now;
    const until = now + TIME_EPSILON_MS;
    for (const timer of this.list)
      if (timer.every > 0) while (timer.at <= until) timer.at += timer.every;
    this.list = this.list.filter((timer) => timer.at > until);
  }

  /** Cancels every timer. */
  clear(): void {
    this.list = [];
  }

  /** Number of pending timers. */
  get size(): number {
    return this.list.length;
  }

  /**
   * In-memory state for rollback: due times of the current timers. Timers hold callbacks, so this
   * state is not JSON; saves on disk do not include timers.
   */
  capture(): TimersState {
    return { now: this.now, timers: this.list.map((timer) => [timer, timer.at] as const) };
  }

  /** Returns to a state from {@link capture}: timers created since are dropped. */
  restore(state: TimersState): void {
    this.now = state.now;
    this.list = state.timers.map(([timer, at]) => {
      timer.at = at;
      return timer;
    });
  }

  private add(ms: number, every: number, callback: () => void, holdsSync = false): Unsubscribe {
    const at = this.now + Math.max(0, ms);
    const timer: Timer = { id: this.nextId++, at, every, callback, holdsSync };
    this.list.push(timer);
    return () => {
      this.list = this.list.filter((t) => t !== timer);
    };
  }
}

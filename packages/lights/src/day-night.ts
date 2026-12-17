import { GameObject, type Unsubscribe } from '@blacklight/core';
import { mixColor } from './color';

/** A named point of the day with its ambient light. */
export interface DayMoment<Name extends string = string> {
  /** Name passed to the listeners. */
  name: Name;
  /** Hour of the day it starts, 0 to 24. */
  at: number;
  /** Ambient light at that hour; between two moments the color moves from one to the next. */
  color: number;
}

/** Moments of a {@link DayNight} that sets none. */
export type DefaultMoment = 'dawn' | 'day' | 'dusk' | 'night';

/** What a moment listener gets. */
export interface MomentEvent<Name extends string = string> {
  /** The moment that started. */
  name: Name;
  /** Days since the clock started, from 0. */
  day: number;
}

const DEFAULT: DayMoment<DefaultMoment>[] = [
  { name: 'night', at: 0, color: 0x1c2450 },
  { name: 'dawn', at: 6, color: 0xc88a78 },
  { name: 'day', at: 9, color: 0xffffff },
  { name: 'dusk', at: 18, color: 0xd98a5c },
  { name: 'night', at: 21, color: 0x1c2450 },
];

/** Hours this close count as reached: float drift must not delay a moment by a step. */
const EPSILON = 1e-7;

/**
 * A {@link DayNight} with moments of your own: their names are the type parameter.
 *
 * @example
 * ```ts
 * import { DayCycle } from '@blacklight/lights';
 *
 * class MarketClock extends DayCycle<'open' | 'closed'> {
 *   moments = [
 *     { name: 'open' as const, at: 8, color: 0xffffff },
 *     { name: 'closed' as const, at: 20, color: 0x283060 },
 *   ];
 * }
 * ```
 */
export abstract class DayCycle<Name extends string> extends GameObject {
  /** Hour of the day, 0 to 24 (17.5 is half past five). Set it to jump; no moment fires. */
  hour = 12;
  /** Days passed since the clock started. */
  day = 0;
  /** Seconds of game time for 24 hours. */
  dayLength = 600;
  /** Whether time passes. */
  running = true;
  /** The moments of a day, in any order. */
  abstract moments: DayMoment<Name>[];

  private readonly momentListeners = new Set<(event: MomentEvent<Name>) => void>();

  constructor() {
    super();
    // The listeners are functions, not state; everything else here is saved.
    Object.defineProperty(this, 'momentListeners', { enumerable: false });
  }

  private get sorted(): DayMoment<Name>[] {
    return [...this.moments].sort((a, b) => a.at - b.at);
  }

  /** The moment the clock is in, `undefined` when there are no moments. */
  get moment(): Name | undefined {
    const list = this.sorted;
    return (list.findLast((m) => m.at <= this.hour + EPSILON) ?? list.at(-1))?.name;
  }

  /** Ambient light now. */
  get color(): number {
    const list = this.sorted;
    if (list.length === 0) return 0xffffff;
    let next = list.findIndex((m) => m.at > this.hour);
    if (next < 0) next = list.length;
    const from = list[(next - 1 + list.length) % list.length]!;
    const to = list[next % list.length]!;
    const span = (to.at - from.at + 24) % 24 || 24;
    const passed = (this.hour - from.at + 24) % 24;
    return mixColor(from.color, to.color, Math.min(1, passed / span));
  }

  /**
   * Calls `listener` when a moment starts. A moment with the same name as the one before it (a
   * night written as 21:00 and 0:00) does not start again. Returns a function that removes the
   * listener.
   */
  onMoment(listener: (event: MomentEvent<Name>) => void): Unsubscribe {
    this.momentListeners.add(listener);
    return () => this.momentListeners.delete(listener);
  }

  /** Moves the clock forward by `hours`, starting the moments on the way. */
  advance(hours: number): void {
    if (!(hours > 0)) return;
    const list = this.sorted;
    let left = hours;
    while (left > 0) {
      const here = this.hour;
      const next = list.find((m) => m.at > here + EPSILON && m.at < 24);
      const stop = next ? next.at : 24;
      if (here + left < stop - EPSILON) {
        this.hour = here + left;
        return;
      }
      const before = this.moment;
      left -= stop - here;
      let started = next;
      if (next) {
        this.hour = next.at;
      } else {
        this.hour = 0;
        this.day++;
        started = list.find((m) => m.at <= EPSILON);
      }
      if (started && started.name !== before) this.emitMoment(started.name);
      // Less than float drift left: the clock is at the moment.
      if (left <= EPSILON) return;
    }
  }

  private emitMoment(name: Name): void {
    for (const listener of [...this.momentListeners]) listener({ name, day: this.day });
  }

  protected override stepInternal(dt: number): void {
    if (this.running && this.dayLength > 0) this.advance((dt * 24) / this.dayLength);
  }
}

/**
 * Clock of a scene that tints its lit layers over the day. It runs on game time (it stops in a
 * pause and follows `game.time.scale`) and is saved with the scene's snapshots like any object.
 *
 * @example
 * ```ts
 * import { DayNight } from '@blacklight/lights';
 *
 * const clock = this.spawn(DayNight, { hour: 17, dayLength: 240 }); // a day lasts 4 minutes
 * clock.onMoment(({ name }) => {
 *   for (const lamp of this.findAll(StreetLamp)) lamp.visible = name === 'night';
 * });
 * ```
 */
export class DayNight extends DayCycle<DefaultMoment> {
  override moments: DayMoment<DefaultMoment>[] = DEFAULT.map((m) => ({ ...m }));
}

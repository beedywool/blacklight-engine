import { EventBus, type Unsubscribe } from './events';
import type { StateValues } from './register';
import type { SaveData } from './save/config';

/** A value `game.state` can keep: anything JSON can write. */
export type StateValue =
  | string
  | number
  | boolean
  | null
  | readonly StateValue[]
  | {
      /** A field of the object. */
      readonly [key: string]: StateValue;
    };

/** Values accepted when a store declares none: any name. */
export type AnyStateValues = Record<string, StateValue>;

/** The values of `game.state`: {@link StateValues} when the game declares some, else any. */
export type GameStateValues = keyof StateValues extends never ? AnyStateValues : StateValues;

/** Names of the values that are numbers. */
export type CounterKey<Values extends object> = {
  [K in keyof Values & string]: Extract<Values[K], number> extends never ? never : K;
}[keyof Values & string];

/** Names of the values that are booleans. */
export type SwitchKey<Values extends object> = {
  [K in keyof Values & string]: Extract<Values[K], boolean> extends never ? never : K;
}[keyof Values & string];

/** One change of `game.state`. */
export interface StateChange<Values extends object = GameStateValues> {
  /** Name of the value. */
  key: keyof Values & string;
  /** Its new value, `undefined` when it was deleted and has no default. */
  value: unknown;
  /** What it was. */
  previous: unknown;
  /**
   * `'set'`: the game changed it. `'load'`: a save was loaded or a new game started.
   * `'restore'`: a scene snapshot was restored (rollback, hot reload).
   */
  cause: 'set' | 'load' | 'restore';
}

/** Events of `game.state.events`. */
export interface StateEvents<Values extends object = GameStateValues> {
  /** A value changed. */
  change: StateChange<Values>;
}

/**
 * Where a state keeps its values: the save data of the game (structural, `SaveManager` satisfies
 * it).
 */
export interface StateHost {
  /** The current save data. */
  data: SaveData;
}

/** Field of the save data that holds the state: a name no game uses for its own data. */
const FIELD = '$state';

function equal(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  return (
    typeof a === 'object' &&
    typeof b === 'object' &&
    a !== null &&
    b !== null &&
    JSON.stringify(a) === JSON.stringify(b)
  );
}

function check(key: string, value: unknown, at = key): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (Array.isArray(value)) return value.forEach((item, i) => check(key, item, `${at}[${i}]`));
  const proto: unknown = typeof value === 'object' && Object.getPrototypeOf(value);
  if (typeof value === 'object' && (proto === Object.prototype || proto === null)) {
    for (const [name, item] of Object.entries(value)) check(key, item, `${at}.${name}`);
    return;
  }
  throw new Error(
    `game.state cannot keep ${at} = ${typeof value === 'object' ? (value.constructor?.name ?? 'an object') : String(value)}: values are saved as JSON. Use strings, finite numbers, booleans, null, arrays and plain objects (an object of the scene by its name or id).`,
  );
}

/** Values and listeners shared by a state and its scopes. */
class Core {
  readonly events = new EventBus<StateEvents<AnyStateValues>>();
  readonly defaults = new Map<string, StateValue>();
  /** The values as of the last change, to tell what a loaded save changed. */
  private known: Record<string, StateValue> = {};
  private source: SaveData | undefined;

  constructor(private readonly host: StateHost) {}

  /** The stored values; notices a save that was loaded or replaced since the last call. */
  values(): Record<string, StateValue> {
    const { data } = this.host;
    const values = (data[FIELD] ?? {}) as Record<string, StateValue>;
    if (data !== this.source) {
      this.source = data;
      this.announce(values, 'load');
    }
    return values;
  }

  read(key: string): StateValue | undefined {
    const values = this.values();
    return Object.hasOwn(values, key) ? values[key] : this.defaults.get(key);
  }

  write(key: string, value: StateValue | undefined): void {
    if (value !== undefined) check(key, value);
    const previous = this.read(key);
    const values = this.values();
    if (value === undefined ? !Object.hasOwn(values, key) : Object.is(values[key], value)) return;
    // A new object each time, so snapshots can share the old one.
    const next = { ...values };
    if (value === undefined) delete next[key];
    else next[key] = value;
    this.host.data[FIELD] = next;
    this.known = next;
    const now = this.read(key);
    if (!equal(previous, now))
      this.events.emit('change', { key, value: now, previous, cause: 'set' });
  }

  replace(values: Record<string, StateValue>): void {
    this.values();
    if (values === this.known) return;
    if (Object.keys(values).length > 0 || this.host.data[FIELD]) this.host.data[FIELD] = values;
    this.announce(values, 'restore');
  }

  private announce(values: Record<string, StateValue>, cause: 'load' | 'restore'): void {
    const before = this.known;
    this.known = values;
    for (const key of new Set([...Object.keys(before), ...Object.keys(values)])) {
      const previous = Object.hasOwn(before, key) ? before[key] : this.defaults.get(key);
      const value = Object.hasOwn(values, key) ? values[key] : this.defaults.get(key);
      if (!equal(previous, value)) this.events.emit('change', { key, value, previous, cause });
    }
  }
}

/**
 * `game.state`: what happened in the game so far, as named values: switches (`true` / `false`),
 * counters and variables. Scenes, dialogues, quests and the UI read and write the same values and
 * hear about changes.
 *
 * The values live in the save data (`game.save.data`), so `game.save.save()` writes them and
 * `load()` brings them back; scene snapshots hold them too, so rollback and hot reload rewind
 * them. Names and types come from {@link StateValues}.
 *
 * @example
 * ```ts
 * this.game.state.define({ coins: 0, 'bridge-repaired': false });
 *
 * this.game.state.add('coins', 5);
 * if (this.game.state.is('bridge-repaired')) this.openBridge();
 * this.disposables.add(this.game.state.watch('coins', (coins) => (this.label.text = `${coins}`)));
 * ```
 */
export class GameState<Values extends object = GameStateValues> {
  /** @internal */
  protected readonly core: Core;
  private readonly prefix: string;

  constructor(
    host: StateHost | GameState<object>,
    /** Start of the names of this state's values, for {@link GameState.scope}. */
    prefix = '',
  ) {
    this.core = host instanceof GameState ? host.core : new Core(host);
    this.prefix = prefix;
  }

  /** Every change, of every scope; {@link watch} listens to one value. */
  get events(): EventBus<StateEvents<AnyStateValues>> {
    return this.core.events;
  }

  /**
   * Sets what values are before anything is set. Defaults are not written to saves: a value added
   * in an update of the game has its default in older saves.
   */
  define(defaults: Partial<Values>): void {
    for (const [key, value] of Object.entries(defaults)) {
      check(key, value);
      this.core.defaults.set(this.prefix + key, value as StateValue);
    }
  }

  /** A value; `undefined` when it was never set and has no default. */
  get<K extends keyof Values & string>(key: K): Values[K] | undefined;
  /** A value, or `fallback` when it was never set and has no default. */
  get<K extends keyof Values & string>(key: K, fallback: Values[K]): Values[K];
  get(key: string, fallback?: unknown): unknown {
    return this.core.read(this.prefix + key) ?? fallback;
  }

  /**
   * Sets a value. Objects and arrays are kept as given: set a new one to change them
   * (`set('party', [...party, 'ann'])`), as listeners and snapshots do not see changes inside.
   *
   * @throws Error when the value cannot be saved as JSON.
   */
  set<K extends keyof Values & string>(key: K, value: Values[K]): void {
    this.core.write(this.prefix + key, value as StateValue);
  }

  /** `true` when a switch is on. */
  is(key: SwitchKey<Values>): boolean {
    return this.core.read(this.prefix + key) === true;
  }

  /** Flips a switch; returns its new value. */
  toggle(key: SwitchKey<Values>): boolean {
    const value = !this.is(key);
    this.core.write(this.prefix + key, value);
    return value;
  }

  /** Adds to a counter (from 0 when it was never set); returns its new value. */
  add(key: CounterKey<Values>, amount = 1): number {
    const value = this.core.read(this.prefix + key) ?? 0;
    if (typeof value !== 'number') {
      throw new Error(
        `game.state.add("${key}") needs a number; it holds ${JSON.stringify(value)}. Use set() for other values.`,
      );
    }
    this.core.write(this.prefix + key, value + amount);
    return value + amount;
  }

  /** `true` when the value was set (a default alone does not count). */
  has(key: keyof Values & string): boolean {
    return Object.hasOwn(this.core.values(), this.prefix + key);
  }

  /** Forgets a value: it has its default again. */
  delete(key: keyof Values & string): void {
    this.core.write(this.prefix + key, undefined);
  }

  /**
   * Calls `listener` when a value changes, by `set`, by a loaded save or by a restored snapshot.
   * Returns a function that stops it; give it to `this.disposables.add()` in a scene or an object.
   */
  watch<K extends keyof Values & string>(
    key: K,
    listener: (value: Values[K] | undefined, change: StateChange<Values>) => void,
  ): Unsubscribe {
    return this.core.events.on('change', (change) => {
      if (change.key !== this.prefix + key) return;
      listener(change.value as Values[K] | undefined, { ...change, key });
    });
  }

  /** The values set so far, without defaults: a copy for debugging or a condition on many. */
  entries(): Partial<Values> {
    const out: Record<string, StateValue> = {};
    for (const [key, value] of Object.entries(this.core.values()))
      if (key.startsWith(this.prefix)) out[key.slice(this.prefix.length)] = value;
    return out as Partial<Values>;
  }

  /**
   * A typed state whose names start with `prefix:`, for a package or a system that keeps its own
   * values next to the game's (quests, map events). Same save, same events.
   *
   * @example
   * ```ts
   * const chests = this.game.state.scope<Record<string, boolean>>('chest');
   * chests.set('cave-2', true); // stored as "chest:cave-2"
   * ```
   */
  scope<V extends object = AnyStateValues>(prefix: string): GameState<V> {
    return new GameState<V>(this as unknown as GameState<object>, `${this.prefix}${prefix}:`);
  }

  /** @internal The values for a scene snapshot; never modified afterwards. */
  capture(): Record<string, StateValue> {
    return this.core.values();
  }

  /** @internal Returns to values from {@link capture}. */
  restore(values: Record<string, unknown>): void {
    this.core.replace(values as Record<string, StateValue>);
  }

  /** @internal Called by the save manager once its data was replaced. */
  refresh(): void {
    this.core.values();
  }
}

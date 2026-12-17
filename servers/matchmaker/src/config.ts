import { MAX_ID_LENGTH, MAX_PLAYERS } from '@blacklight/net/protocol';
import { PRESETS, type PresetName } from './presets';
import type { MatchRule, RatingRule } from './rules';

/** A moment of a {@link Widening}: seconds waited, and what is accepted from then on. */
export type WideningPoint = [seconds: number, accepted: number | 'any'];

/**
 * What a player accepts as the wait gets longer: one value for good, `'any'`, `steps` (each value
 * holds until the next), or a `curve` (straight lines between the points). The last value stays.
 *
 * @example
 * ```ts
 * const steps: Widening = { steps: [[0, 100], [20, 250], [60, 'any']] };
 * const curve: Widening = { curve: [[0, 100], [60, 500]] }; // 300 after 30 seconds
 * ```
 */
export type Widening = number | 'any' | { steps: WideningPoint[] } | { curve: WideningPoint[] };

/** How much each criterion counts when several matches are possible. `0` ignores it. */
export interface MatchWeights {
  /** Gap between the highest and the lowest rating, per 100 points. @defaultValue `1` */
  skill?: number;
  /** Latency of the worst placed party, per 100 ms. @defaultValue `1` */
  latency?: number;
  /** Gap between the average ratings of the teams, per 100 points. @defaultValue `1` */
  balance?: number;
  /** Difference of party sizes, per player. @defaultValue `0.5` */
  party?: number;
  /** For taking parties that wait, per minute each has waited. @defaultValue `0.5` */
  wait?: number;
  /** Opponents met recently, per pair (see `recent`). @defaultValue `1` */
  recent?: number;
}

/** One game mode people queue for. Every option has a default. */
export interface ModeConfig {
  /** Starts from a named set of options, which the others here replace. */
  preset?: PresetName;
  /** Players of a full match, 2 to 8. @defaultValue `2`, or the sum of `teams` */
  players?: number;
  /** Fewest players to begin with, when `tooFew` allows it. @defaultValue `players`; `2` with `tooFew: 'start'`, `1` with `'bots'` */
  min?: number;
  /** Size of each team, `[2, 2]` for two against two. Unset: no teams. */
  teams?: number[];
  /** Roles each team needs, with how many of each: `{ tank: 1, healer: 1, damage: 2 }`. They add up to the size of a team. */
  roles?: { [role: string]: number };
  /** Parties: players who queue together. They always end in the same match. */
  party?: {
    /** Fewest players of a party. @defaultValue `1` */
    min?: number;
    /** Most players of a party. @defaultValue `players - 1`, or the largest team */
    max?: number;
    /** `'team'` keeps a party in one team, `'match'` may split it over the teams. @defaultValue `'team'` */
    together?: 'team' | 'match';
    /**
     * Accepted difference between the largest party of each team, or of the match without teams. `0`:
     * a party of two only meets another party of two. @defaultValue `'any'`
     */
    difference?: Widening;
  };
  /** Regions this mode is played in. @defaultValue all of them */
  regions?: string[];
  /** Accepted latency to the relay, in ms. The closest region of a player is always accepted. @defaultValue 60 at first, 120 after 20 s, 250 after 45 s, any after 60 s */
  latency?: Widening;
  /** Latency nobody plays with, however long the wait. @defaultValue none */
  maxLatency?: number;
  /** Accepted distance between two ratings, or `false` to ignore skill. @defaultValue 100 at first, 550 after 45 s, any after 60 s */
  skill?: Widening | false;
  /** Accepted distance between the average ratings of two teams. The best balance is chosen in any case. @defaultValue `'any'` */
  balance?: Widening;
  /** What makes one possible match better than another. */
  weights?: MatchWeights;
  /** Players met in the last `minutes`: choose them less, choose them more, or do not look. @defaultValue `'ignore'` */
  recent?: { opponents: 'avoid' | 'prefer' | 'ignore'; minutes?: number };
  /**
   * When the longest waiting party has waited `after` seconds without a full match: keep waiting,
   * start with at least `min` players, or fill the seats with bots of the game. @defaultValue `'wait'`, or `'start'` when `min` is below `players`; after 30 seconds
   */
  tooFew?: 'wait' | 'start' | 'bots' | { then: 'wait' | 'start' | 'bots'; after?: number };
  /** Seconds in the queue before giving up. @defaultValue `180` */
  timeout?: number;
  /** Everybody must accept the match first, within this many seconds. @defaultValue `false` */
  accept?: number | false;
  /**
   * Place in the queue after a match that fell through because of somebody else: `'keep'` the time
   * waited, `'front'` before everybody, `'back'` as a new search. @defaultValue `'keep'`
   */
  afterFailure?: 'keep' | 'front' | 'back';
  /**
   * For declining or leaving a match before it begins: seconds without searching, `times` more at
   * each repeat up to `max`, forgotten after `forget` seconds. @defaultValue `false`
   */
  penalty?: false | { seconds?: number; times?: number; max?: number; forget?: number };
  /** How ratings start and change. */
  rating?: {
    /** Rating of somebody who has none. @defaultValue `1000` */
    start?: number;
    /** Most points won or lost in a match. @defaultValue `32` */
    change?: number;
    /** First matches of a player, which move the rating faster. @defaultValue `{ matches: 0, change: 64 }` */
    placement?: { matches?: number; change?: number };
    /** No rating goes below. @defaultValue `0` */
    floor?: number;
  };
  /** Your own match rule, on top of the limits above. Code only, see {@link MatchRule}. */
  rule?: MatchRule;
  /** Your own rating update, in place of Elo. Code only, see {@link RatingRule}. */
  rate?: RatingRule;
}

/** Protection against abuse, for the whole server. */
export interface LimitsConfig {
  /** Connections at once. @defaultValue `5000` */
  connections?: number;
  /** Connections at once from one address. @defaultValue `20` */
  perAddress?: number;
  /** New connections per minute from one address. @defaultValue `60` */
  connectsPerMinute?: number;
  /** Messages a connection may send at once. @defaultValue `20` */
  burst?: number;
  /** Messages per second it earns back. @defaultValue `1` */
  messagesPerSecond?: number;
}

/** What the server is set up for. Everything is optional: without it, any game finds matches of two. */
export interface MatchmakerConfig {
  /** Relay address of each region, as the players reach it. @defaultValue one region, a relay on port 5360 of the matchmaker's host */
  regions?: { [name: string]: string };
  /** Modes of each game, by game id (`id` in game.config.ts). A game with no mode (`{}`) accepts any mode name, with the defaults. @defaultValue any game */
  games?: { [id: string]: { [mode: string]: ModeConfig } };
  /** Protection against abuse. */
  limits?: LimitsConfig;
  /** Milliseconds between two rounds of matching, 50 to 60000. @defaultValue `500` */
  interval?: number;
}

/**
 * Types a configuration written in code (`matchmaker.config.mjs`), which can hold functions.
 *
 * @example
 * ```ts
 * import { defineMatchmaker } from '@blacklight/matchmaker';
 *
 * export default defineMatchmaker({
 *   regions: { eu: 'wss://relay.example.com' },
 *   games: { 'dev.example.mygame': { duel: { preset: 'ranked' } } },
 * });
 * ```
 */
export function defineMatchmaker(config: MatchmakerConfig): MatchmakerConfig {
  return config;
}

/** Accepted value after a wait, `Infinity` for `'any'`. */
export type Accepts = (seconds: number) => number;

/** A mode with every value known. */
export interface Mode {
  players: number;
  min: number;
  teams: number[] | undefined;
  roles: [role: string, count: number][] | undefined;
  party: { min: number; max: number; together: 'team' | 'match'; difference: Accepts };
  regions: string[];
  latency: Accepts;
  maxLatency: number;
  skill: Accepts | undefined;
  balance: Accepts;
  weights: Required<MatchWeights>;
  recent: { opponents: 'avoid' | 'prefer' | 'ignore'; minutes: number };
  tooFew: { then: 'wait' | 'start' | 'bots'; after: number };
  timeout: number;
  accept: number | undefined;
  afterFailure: 'keep' | 'front' | 'back';
  penalty: { seconds: number; times: number; max: number; forget: number } | undefined;
  rating: {
    start: number;
    change: number;
    placement: { matches: number; change: number };
    floor: number;
  };
  rule: MatchRule | undefined;
  rate: RatingRule | undefined;
}

/** A checked configuration. */
export interface ResolvedConfig {
  regions: Map<string, string>;
  /** `undefined`: any game. A game whose value is `undefined` accepts any mode name. */
  games: Map<string, Map<string, Mode> | undefined> | undefined;
  /** For modes the configuration does not name. */
  anyMode: Mode;
  limits: Required<LimitsConfig>;
  interval: number;
}

type Json = Record<string, unknown>;
const isRecord = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Reads options and collects what is wrong, so that one run shows every problem. */
class Reader {
  constructor(
    readonly source: Json,
    private readonly where: string,
    private readonly issues: string[],
    known: readonly string[],
  ) {
    for (const key of Object.keys(source)) {
      if (key === 'backfill')
        this.issue(key, 'does not exist: a match that runs cannot take new players');
      else if (!known.includes(key))
        this.issue(key, `does not exist. Options here: ${known.join(', ')}`);
    }
  }

  issue(key: string, what: string): void {
    this.issues.push(`${this.where}: \`${key}\` ${what}`);
  }

  number(key: string, min: number, max: number, fallback: number, whole = false): number {
    const value = this.source[key];
    if (value === undefined) return fallback;
    if (typeof value === 'number' && value >= min && value <= max)
      if (!whole || Number.isInteger(value)) return value;
    this.issue(key, `must be a ${whole ? 'whole ' : ''}number from ${min} to ${max}`);
    return fallback;
  }

  choice<T extends string>(key: string, values: readonly T[], fallback: T): T {
    const value = this.source[key];
    if (value === undefined) return fallback;
    if (values.includes(value as T)) return value as T;
    this.issue(key, `must be one of: ${values.join(', ')}`);
    return fallback;
  }

  inner(key: string, known: readonly string[]): Reader {
    const value = this.source[key];
    if (value !== undefined && !isRecord(value)) this.issue(key, 'must be an object');
    return new Reader(
      isRecord(value) ? value : {},
      `${this.where}, \`${key}\``,
      this.issues,
      known,
    );
  }

  code<T>(key: string): T | undefined {
    const value = this.source[key];
    if (value !== undefined && typeof value !== 'function')
      this.issue(key, 'must be a function, in a configuration written in JavaScript');
    return typeof value === 'function' ? (value as T) : undefined;
  }

  widening(key: string, fallback: Widening): Accepts {
    const value = this.source[key] ?? fallback;
    const accepted = (v: unknown) =>
      v === 'any' ? Infinity : typeof v === 'number' && v >= 0 ? v : undefined;
    const constant = accepted(value);
    if (constant !== undefined) return () => constant;
    const points = isRecord(value) ? (value.steps ?? value.curve) : undefined;
    const good =
      isRecord(value) &&
      Object.keys(value).length === 1 &&
      Array.isArray(points) &&
      points.length > 0 &&
      points.every(
        (p, i) =>
          Array.isArray(p) &&
          p.length === 2 &&
          typeof p[0] === 'number' &&
          accepted(p[1]) !== undefined &&
          (i === 0 ? p[0] === 0 : p[0] > (points[i - 1] as number[])[0]!),
      );
    if (!good) {
      this.issue(
        key,
        "must be a number, 'any', { steps: [[0, value], [seconds, value]…] } or { curve: … }, with seconds that start at 0 and go up",
      );
      return () => Infinity;
    }
    const list = (points as WideningPoint[]).map(([at, v]) => [at, accepted(v)!] as const);
    const straight = value.curve !== undefined;
    return (seconds) => {
      let i = list.length - 1;
      while (i > 0 && list[i]![0] > seconds) i--;
      const [from, low] = list[i]!;
      const next = list[i + 1];
      if (!straight || !next || next[1] === Infinity) return low;
      return low + ((next[1] - low) * (seconds - from)) / (next[0] - from);
    };
  }
}

const LATENCY: Widening = {
  curve: [
    [0, 60],
    [20, 120],
    [45, 250],
    [60, 'any'],
  ],
};
const SKILL: Widening = {
  curve: [
    [0, 100],
    [45, 550],
    [60, 'any'],
  ],
};
const MODE_KEYS =
  'preset players min teams roles party regions latency maxLatency skill balance weights recent tooFew timeout accept afterFailure penalty rating rule rate'.split(
    ' ',
  );

function resolveMode(
  options: unknown,
  where: string,
  regions: readonly string[],
  issues: string[],
): Mode {
  if (!isRecord(options)) issues.push(`${where} must be an object`);
  const own = isRecord(options) ? options : {};
  const preset = own.preset as PresetName | undefined;
  if (preset !== undefined && !Object.hasOwn(PRESETS, preset))
    issues.push(`${where}: \`preset\` must be one of: ${Object.keys(PRESETS).join(', ')}`);
  const base = preset !== undefined && Object.hasOwn(PRESETS, preset) ? PRESETS[preset] : {};
  const r = new Reader({ ...base, ...own }, where, issues, MODE_KEYS);

  let teams: number[] | undefined;
  if (own.teams !== undefined) {
    const list = own.teams;
    const good =
      Array.isArray(list) && list.length >= 2 && list.every((n) => Number.isInteger(n) && n >= 1);
    const sum = good ? (list as number[]).reduce((a, b) => a + b, 0) : 0;
    if (!good || sum > MAX_PLAYERS)
      r.issue('teams', `must list two sizes or more, ${MAX_PLAYERS} players in all at most`);
    else teams = list as number[];
  }
  const sum = teams?.reduce((a, b) => a + b, 0);
  const players = r.number('players', 2, MAX_PLAYERS, sum ?? 2, true);
  if (sum !== undefined && players !== sum)
    r.issue('players', `is ${players}, and the teams add up to ${sum}`);

  let roles: Mode['roles'];
  if (own.roles !== undefined) {
    const entries = isRecord(own.roles) ? Object.entries(own.roles) : [];
    const count = entries.reduce((n, [, c]) => n + (Number.isInteger(c) ? (c as number) : NaN), 0);
    if (!teams) r.issue('roles', 'needs `teams`');
    else if (entries.length === 0 || !teams.every((size) => size === count))
      r.issue('roles', 'must give whole numbers that add up to the size of every team');
    else roles = entries as Mode['roles'];
  }

  const few = r.source.tooFew;
  const fewer = isRecord(few)
    ? r.inner('tooFew', ['then', 'after'])
    : new Reader({ then: few }, `${where}, \`tooFew\``, issues, ['then']);
  const asked = own.min !== undefined && own.min !== players;
  const then = fewer.choice('then', ['wait', 'start', 'bots'], asked ? 'start' : 'wait');
  const min = r.number(
    'min',
    1,
    players,
    then === 'wait' ? players : then === 'bots' ? 1 : 2,
    true,
  );
  if (then === 'start' && min < 2) r.issue('min', 'must be 2 or more without bots');
  if (then === 'wait' && asked)
    r.issue('min', "has no effect with `tooFew: 'wait'`: use 'start' or 'bots'");

  const party = r.inner('party', ['min', 'max', 'together', 'difference']);
  const together = party.choice('together', ['team', 'match'], 'team');
  const largest = teams && together === 'team' ? Math.max(...teams) : players - 1;
  const partyMax = party.number('max', 1, largest, largest, true);

  const names = r.source.regions;
  const known =
    Array.isArray(names) && names.length > 0 && names.every((name) => regions.includes(name));
  if (names !== undefined && !known)
    r.issue('regions', `must list some of the regions: ${regions.join(', ')}`);

  const weights = r.inner('weights', ['skill', 'latency', 'balance', 'party', 'wait', 'recent']);
  const recent = r.inner('recent', ['opponents', 'minutes']);
  const rating = r.inner('rating', ['start', 'change', 'placement', 'floor']);
  const placement = rating.inner('placement', ['matches', 'change']);
  const off = !r.source.penalty;
  const penalty = off ? undefined : r.inner('penalty', ['seconds', 'times', 'max', 'forget']);
  const floor = rating.number('floor', -1e6, 1e6, 0);
  const start = rating.number('start', -1e6, 1e6, 1000);
  if (start < floor) rating.issue('start', 'is below `floor`');
  return {
    players,
    min,
    teams,
    roles,
    party: {
      min: party.number('min', 1, partyMax, 1, true),
      max: partyMax,
      together,
      difference: party.widening('difference', 'any'),
    },
    regions: known ? (names as string[]) : [...regions],
    latency: r.widening('latency', LATENCY),
    maxLatency: r.number('maxLatency', 1, 10_000, Infinity),
    skill: r.source.skill === false ? undefined : r.widening('skill', SKILL),
    balance: r.widening('balance', 'any'),
    weights: {
      skill: weights.number('skill', 0, 1000, 1),
      latency: weights.number('latency', 0, 1000, 1),
      balance: weights.number('balance', 0, 1000, 1),
      party: weights.number('party', 0, 1000, 0.5),
      wait: weights.number('wait', 0, 1000, 0.5),
      recent: weights.number('recent', 0, 1000, 1),
    },
    recent: {
      opponents: recent.choice('opponents', ['avoid', 'prefer', 'ignore'], 'ignore'),
      minutes: recent.number('minutes', 1, 1440, 15),
    },
    tooFew: { then, after: fewer.number('after', 0, 3600, 30) },
    timeout: r.number('timeout', 5, 3600, 180),
    accept: r.source.accept === false ? undefined : r.number('accept', 3, 120, NaN) || undefined,
    afterFailure: r.choice('afterFailure', ['keep', 'front', 'back'], 'keep'),
    penalty: penalty && {
      seconds: penalty.number('seconds', 1, 86_400, 30),
      times: penalty.number('times', 1, 100, 2),
      max: penalty.number('max', 1, 86_400, 600),
      forget: penalty.number('forget', 1, 604_800, 3600),
    },
    rating: {
      start,
      floor,
      change: rating.number('change', 0, 1e6, 32),
      placement: {
        matches: placement.number('matches', 0, 1000, 0, true),
        change: placement.number('change', 0, 1e6, 64),
      },
    },
    rule: r.code<MatchRule>('rule'),
    rate: r.code<RatingRule>('rate'),
  };
}

/** Checks a configuration and fills in the defaults. Throws an error that lists every problem. */
export function resolveConfig(config: unknown = {}): ResolvedConfig {
  const issues: string[] = [];
  if (!isRecord(config)) issues.push('it must be an object');
  const r = new Reader(isRecord(config) ? config : {}, 'configuration', issues, [
    'regions',
    'games',
    'limits',
    'interval',
  ]);
  const name = (value: string, what: string) => {
    if (!value || value.length > MAX_ID_LENGTH)
      issues.push(`${what} "${value}" must have 1 to ${MAX_ID_LENGTH} characters`);
  };
  const record = (key: string): [string, unknown][] | undefined => {
    const value = r.source[key];
    if (value === undefined) return undefined;
    if (isRecord(value) && Object.keys(value).length > 0) return Object.entries(value);
    r.issue(key, 'must be an object with at least one entry, or be left out');
    return [];
  };
  const regions = new Map<string, string>();
  for (const [region, url] of record('regions') ?? []) {
    name(region, 'region');
    if (typeof url === 'string' && /^wss?:\/\/\S+$/.test(url)) regions.set(region, url);
    else issues.push(`region "${region}" needs the relay's ws:// or wss:// address`);
  }
  if (r.source.regions === undefined) regions.set('default', '');
  const names = [...regions.keys()];
  const games = record('games')?.map(([id, modes]) => {
    name(id, 'game');
    if (!isRecord(modes)) issues.push(`the modes of "${id}" must be an object`);
    const entries = isRecord(modes) ? Object.entries(modes) : [];
    for (const [mode] of entries) name(mode, 'mode');
    const resolved = entries.map(
      ([mode, o]) => [mode, resolveMode(o, `mode "${mode}" of "${id}"`, names, issues)] as const,
    );
    return [id, resolved.length > 0 ? new Map(resolved) : undefined] as const;
  });
  const limits = r.inner('limits', [
    'connections',
    'perAddress',
    'connectsPerMinute',
    'burst',
    'messagesPerSecond',
  ]);
  const result: ResolvedConfig = {
    regions,
    games: games && new Map(games),
    anyMode: resolveMode({}, 'defaults', names, []),
    limits: {
      connections: limits.number('connections', 1, 1e6, 5000, true),
      perAddress: limits.number('perAddress', 1, 1e6, 20, true),
      connectsPerMinute: limits.number('connectsPerMinute', 1, 1e6, 60, true),
      burst: limits.number('burst', 5, 1e4, 20, true),
      messagesPerSecond: limits.number('messagesPerSecond', 0.1, 1000, 1),
    },
    interval: r.number('interval', 50, 60_000, 500),
  };
  if (issues.length > 0)
    throw new Error(`The matchmaker configuration is not valid:\n- ${issues.join('\n- ')}`);
  return result;
}

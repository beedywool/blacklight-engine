import type { MatchmakingMessage, PartyAttributes } from '@blacklight/net/protocol';
import type { MatchmakerConfig } from './config';
import { MatchmakerHub, type PeerHandle } from './hub';

/** Who plays in a {@link simulate} run. Every value has a default. */
export interface Population {
  /** Minutes of simulated time. @defaultValue `60` */
  minutes?: number;
  /** Parties that start a search, per minute. @defaultValue `10` */
  perMinute?: number;
  /** Average rating. @defaultValue the `rating.start` of the mode */
  rating?: number;
  /** Standard deviation of the ratings. @defaultValue `250` */
  deviation?: number;
  /** Share of each party size. @defaultValue `{ 1: 1 }` */
  parties?: { [size: number]: number };
  /**
   * Where players live: the share of each place and its latency to each region of the
   * configuration, in ms. @defaultValue one place, 30 ms from the first region and 60 ms more for each next one
   */
  places?: { share: number; latency: { [region: string]: number } }[];
  /** Share of each role; a player accepts one. @defaultValue every player accepts every role */
  roles?: { [role: string]: number };
  /** Share of the parties that leave a match before it begins. @defaultValue `0` */
  leave?: number;
  /** Values for your own rule. Code only. */
  attributes?: (random: () => number) => PartyAttributes;
}

/** Options of {@link simulate}. */
export interface SimulateOptions extends Population {
  /** Game of the configuration. @defaultValue the first one */
  game?: string;
  /** Mode of the game. @defaultValue the first one */
  mode?: string;
  /** The same seed gives the same report. @defaultValue `1` */
  seed?: number;
}

/** Spread of a value. */
export interface Spread {
  median: number;
  p90: number;
  max: number;
}

/** What a {@link simulate} run gives. */
export interface SimulationReport {
  /** Parties that searched. */
  parties: number;
  /** Parties that played. */
  matched: number;
  /** Parties that gave up after the `timeout` of the mode. */
  unmatched: number;
  /** Parties that left a match or did not accept it. */
  left: number;
  /** Parties still in the queue at the end. */
  waiting: number;
  /** Matches that began, and those that fell through. */
  matches: number;
  failed: number;
  /** Seconds from the search to the match, of the parties that played. */
  wait: Spread;
  /** Highest rating minus the lowest, per match. */
  skillGap: Spread;
  /** Distance between the average ratings of the teams, per match. */
  balance: Spread;
  /** Latency of each party that played, in ms. */
  latency: Spread;
  /** Players per match, on average. */
  players: number;
  /** Seats given to bots, in all. */
  bots: number;
}

/** Small seeded generator (mulberry32): the report must not change from one run to the next. */
function generator(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function spread(values: number[]): Spread {
  const sorted = values.sort((a, b) => a - b);
  const at = (share: number) =>
    Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0);
  return { median: at(0.5), p90: at(0.9), max: at(1) };
}

interface Player {
  peer: PeerHandle;
  rating: number;
  size: number;
  latency: { [region: string]: number };
  since: number;
  leaves: boolean;
  state: 'waiting' | 'playing' | 'left' | 'unmatched';
}

/**
 * Runs the real matchmaker on made-up players, in simulated time, and says how long they waited and
 * how good the matches were. Same configuration, population and seed: same report. Compare two
 * configurations before you put one online.
 *
 * @example
 * ```ts
 * const report = simulate(config, { mode: 'duel', perMinute: 4, minutes: 120 });
 * console.log(report.wait.median, report.skillGap.p90, report.unmatched);
 * ```
 */
export function simulate(
  config: MatchmakerConfig = {},
  options: SimulateOptions = {},
): SimulationReport {
  const game = options.game ?? Object.keys(config.games ?? {})[0] ?? 'game';
  const mode = options.mode ?? Object.keys(config.games?.[game] ?? {})[0] ?? 'default';
  const regions = Object.keys(config.regions ?? { default: '' });
  const places = options.places ?? [
    { share: 1, latency: Object.fromEntries(regions.map((region, i) => [region, 30 + i * 60])) },
  ];
  const random = generator(options.seed ?? 1);
  const pick = <T>(list: readonly (readonly [T, number])[]): T => {
    let at = random() * list.reduce((sum, [, share]) => sum + share, 0);
    for (const [value, share] of list) if ((at -= share) < 0) return value;
    return list.at(-1)![0];
  };
  const sizes = Object.entries(options.parties ?? { 1: 1 }).map(
    ([n, s]) => [Number(n), s] as const,
  );
  const roles = options.roles && Object.entries(options.roles);
  const deviation = options.deviation ?? 250;
  const average = options.rating ?? config.games?.[game]?.[mode]?.rating?.start ?? 1000;

  let now = 0;
  const hub = new MatchmakerHub({
    config: { ...config, limits: { connections: 1e6, burst: 1e4 } },
    now: () => now,
  });
  const players: Player[] = [];
  const rooms = new Map<string, { players: Player[]; region: string; expected: number }>();
  const waits: number[] = [];
  const gaps: number[] = [];
  const balances: number[] = [];
  const latencies: number[] = [];
  let seats = 0;
  let bots = 0;
  let refused: string | undefined;

  const arrive = () => {
    // Box-Muller: ratings gather around the average.
    const far = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
    const size = pick(sizes);
    const player: Player = {
      peer: undefined as never,
      rating: Math.round(average + far * deviation),
      size,
      latency: pick(places.map((place) => [place.latency, place.share] as const)),
      since: now,
      leaves: random() < (options.leave ?? 0),
      state: 'waiting',
    };
    // What the hub says is handled after its tick, as it would be over a network.
    player.peer = hub.connect({
      send: (data) => inbox.push([player, JSON.parse(data) as MatchmakingMessage]),
      close() {},
    });
    const tell = (message: object) => player.peer.receive(JSON.stringify(message));
    tell({ t: 'hello', version: 1, game, player: `p${players.length}` });
    tell({
      t: 'queue',
      mode,
      party: size,
      regions: player.latency,
      rating: player.rating,
      ...(roles && { roles: Array.from({ length: size }, () => [pick(roles)]) }),
      ...(options.attributes && { attributes: options.attributes(random) }),
    });
    players.push(player);
  };

  const inbox: [Player, MatchmakingMessage][] = [];
  const answer = () => {
    for (let entry = inbox.shift(); entry; entry = inbox.shift()) {
      const [player, message] = entry;
      const tell = (t: string) => player.peer.receive(JSON.stringify({ t }));
      const leave = () => {
        player.state = 'left';
        player.peer.close();
      };
      if (player.state !== 'waiting') continue;
      if (message.t === 'error') {
        refused ??= message.message;
        player.state = 'left';
      } else if (message.t === 'timeout') {
        player.state = 'unmatched';
        player.peer.close();
      } else if (message.t === 'proposal') {
        if (player.leaves) leave();
        else tell('accept');
      } else if (message.t === 'player-left') tell('requeue');
      else if (message.t === 'found') {
        if (player.leaves) {
          leave();
          continue;
        }
        const { room, region, teams } = message.match;
        const here = rooms.get(room) ?? { players: [], region, expected: message.match.players };
        rooms.set(room, here);
        here.players.push(player);
        if (here.players.reduce((n, p) => n + p.size, 0) < here.expected) continue;
        // Everybody is there: it begins.
        rooms.delete(room);
        seats += here.expected;
        bots += message.match.bots.length;
        const ratings = here.players.map((p) => p.rating);
        gaps.push(Math.max(...ratings) - Math.min(...ratings));
        for (const p of here.players) {
          p.state = 'playing';
          waits.push((now - p.since) / 1000);
          latencies.push(p.latency[region]!);
        }
        // Parties are in the order of their numbers, which is the order the hub told them in.
        if (teams) balances.push(balanceOf(teams, ratings));
        for (const p of here.players) {
          p.peer.receive('{"t":"started"}');
          p.peer.close();
        }
      }
    }
  };

  const end = (options.minutes ?? 60) * 60_000;
  const each = 60_000 / (options.perMinute ?? 10);
  let next = -Math.log(1 - random()) * each;
  for (now = 0; now < end; now += hub.interval) {
    for (; next <= now; next += -Math.log(1 - random()) * each) arrive();
    hub.tick();
    answer();
  }
  if (refused !== undefined && waits.length === 0)
    throw new Error(`The simulated players were refused: ${refused}`);
  const among = (state: Player['state']) => players.filter((p) => p.state === state).length;
  const failed = hub.modeStats().find((s) => s.game === game && s.mode === mode)?.failed ?? 0;
  return {
    parties: players.length,
    matched: among('playing'),
    unmatched: among('unmatched'),
    left: among('left'),
    waiting: among('waiting'),
    matches: gaps.length,
    failed,
    wait: spread(waits),
    skillGap: spread(gaps),
    balance: spread(balances),
    latency: spread(latencies),
    players: gaps.length ? Math.round((seats / gaps.length) * 10) / 10 : 0,
    bots,
  };
}

function balanceOf(teams: number[][], ratings: number[]): number {
  const sums = new Map<number, [sum: number, players: number]>();
  teams.forEach((own, party) => {
    for (const team of own) {
      const [sum, n] = sums.get(team) ?? [0, 0];
      sums.set(team, [sum + ratings[party]!, n + 1]);
    }
  });
  const averages = [...sums.values()].map(([sum, n]) => sum / n);
  return Math.max(...averages) - Math.min(...averages);
}

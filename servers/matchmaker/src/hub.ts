import { randomBytes } from 'node:crypto';
import {
  MATCHMAKING_VERSION,
  MAX_ID_LENGTH,
  type MatchmakingErrorCode,
  type MatchmakingMessage,
  type MatchmakingRequest,
  type PartyAttributes,
} from '@blacklight/net/protocol';
import { resolveConfig, type MatchmakerConfig, type Mode, type ResolvedConfig } from './config';
import { makeGroups, type Group, type Ticket } from './matcher';
import { defaultRate } from './rules';

/** One client connection, whatever carries it (WebSocket, or a fake in tests). */
export interface Connection {
  send(data: string): void;
  close(code: number, reason: string): void;
}

/** Who connects, given to {@link HubOptions.verify}. */
export interface PlayerClaim {
  game: string;
  player: string;
  token: string | undefined;
}

/** A result the players agreed on, given to {@link HubOptions.onRated}. */
export interface RatedResult {
  game: string;
  mode: string;
  /** Each party: the player who searched for it, its place, its rating and matches after this one. */
  parties: { player: string; place: number; before: number; rating: number; played: number }[];
}

/** Options of a {@link MatchmakerHub}. */
export interface HubOptions {
  /** Regions, games, modes, limits. @defaultValue any game, matches of two */
  config?: MatchmakerConfig;
  /**
   * Checks who connects, with your accounts server for example. Resolve with `false` to refuse, or
   * with the `rating` and the number of matches `played` you keep, used in place of those the game
   * sends. Without it, the server believes the game.
   */
  verify?: (claim: PlayerClaim) => Promise<boolean | { rating?: number; played?: number }>;
  /** Stores new ratings, when you keep them. */
  onRated?: (result: RatedResult) => void;
  /** Log lines: counts only, never a player id or an address. @defaultValue none */
  log?: (line: string) => void;
  /** Clock in ms. @defaultValue `Date.now` */
  now?: () => number;
}

/** Counters of one mode: numbers only, nothing about anybody. */
export interface ModeStats {
  game: string;
  mode: string;
  /** Players in the queue. */
  waiting: number;
  /** Longest wait in the queue now, in seconds. */
  longestWait: number;
  /** Median and 90th percentile of the waits of the last 200 parties matched, in seconds. */
  medianWait: number;
  p90Wait: number;
  /** Since the start of the server: matches made, of which fell through, searches that timed out or were cancelled. */
  matches: number;
  failed: number;
  timeouts: number;
  cancelled: number;
}

/** Handle of a connected client, returned by {@link MatchmakerHub.connect}. */
export interface PeerHandle {
  /** A text frame arrived from the client. */
  receive(data: string): void;
  /** The connection closed. */
  close(): void;
}

interface Queued extends Ticket {
  peer: Peer;
  played: number;
}

interface Queue {
  game: string;
  name: string;
  mode: Mode;
  tickets: Set<Queued>;
  waits: number[];
  matches: number;
  failed: number;
  timeouts: number;
  cancelled: number;
}

/** A match its players were given, until it begins. */
interface Match {
  queue: Queue;
  group: Group<Queued>;
  peers: Set<Peer>;
  /** Waiting for everybody to accept, until `deadline`. */
  accepting: boolean;
  accepted: Set<Peer>;
  deadline: number;
  room: string;
}

interface Peer {
  connection: Connection;
  state: 'new' | 'checking' | 'ready' | 'report' | 'closed';
  game: string;
  player: string;
  /** From `verify`, in place of what the client says. */
  known: { rating?: number; played?: number };
  ticket: Queued | undefined;
  queue: Queue | undefined;
  match: Match | undefined;
  tokens: number;
  refilled: number;
}

/** What is kept of a match that began, to rate it. */
interface Played {
  queue: Queue;
  mode: Mode;
  players: string[];
  ratings: number[];
  played: number[];
  teams: number[] | undefined;
  reports: Map<number, { places: string; peer: Peer }>;
  until: number;
}

const STATUS_EVERY = 3000;
const MAX_RATING = 1e6;
/** A result is accepted this long after the match was made. */
const RESULT_WITHIN = 3 * 3600_000;
const WAITS_KEPT = 200;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isName = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= MAX_ID_LENGTH;
const isRating = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= MAX_RATING;
const keyOf = (game: string, name: string) => JSON.stringify([game, name]);

function attributesOf(value: unknown): PartyAttributes | undefined {
  if (value === undefined) return {};
  if (!isRecord(value)) return undefined;
  const entries = Object.entries(value);
  const good = entries.every(
    ([name, v]) =>
      isName(name) &&
      (typeof v === 'boolean' ||
        (typeof v === 'number' && Number.isFinite(v)) ||
        (typeof v === 'string' && v.length <= MAX_ID_LENGTH)),
  );
  return good && entries.length <= 16 ? (value as PartyAttributes) : undefined;
}

/**
 * Queues and matches, independent of the network layer. Call {@link MatchmakerHub.tick} every
 * {@link MatchmakerHub.interval} ms. Everything is in memory.
 *
 * @example
 * ```ts
 * const hub = new MatchmakerHub({ config });
 * const peer = hub.connect({ send: (d) => socket.send(d), close: (c, r) => socket.close(c, r) });
 * socket.on('message', (data) => peer.receive(String(data)));
 * socket.on('close', () => peer.close());
 * setInterval(() => hub.tick(), hub.interval);
 * ```
 */
export class MatchmakerHub {
  private readonly peers = new Set<Peer>();
  /** By game and player id: a player who connects again takes the place of the first connection. */
  private readonly players = new Map<string, Peer>();
  private readonly queues = new Map<string, Queue>();
  private readonly matches = new Set<Match>();
  /** Matches that began, by room, until their result or {@link RESULT_WITHIN}. */
  private readonly played = new Map<string, Played>();
  /** Players met, by player, for the modes that look at it. */
  private readonly meetings = new Map<string, { other: string; until: number }[]>();
  private readonly penalties = new Map<string, { until: number; next: number; forget: number }>();
  private readonly options: HubOptions;
  private readonly now: () => number;
  private config: ResolvedConfig;
  private made = 0;
  private lastStatus = 0;
  private lastClean = 0;

  constructor(options: HubOptions = {}) {
    this.options = options;
    this.now = options.now ?? Date.now;
    this.config = resolveConfig(options.config);
    this.openQueues();
  }

  /** Milliseconds between two ticks, from the configuration. */
  get interval(): number {
    return this.config.interval;
  }

  /** Limits in force. */
  get limits(): ResolvedConfig['limits'] {
    return this.config.limits;
  }

  /**
   * Takes another configuration without stopping: those who wait keep their place, under the new
   * rules. Players of a mode or a region that is gone leave the queue with an error.
   *
   * @throws Error that lists what is wrong; the configuration in force then stays.
   */
  configure(config: MatchmakerConfig): void {
    this.config = resolveConfig(config);
    const { regions } = this.config;
    for (const [key, queue] of this.queues) {
      const mode = this.modeOf(queue.game, queue.name);
      if (mode) queue.mode = mode;
      else this.queues.delete(key);
      for (const ticket of [...queue.tickets]) {
        const refusal = !mode
          ? ([`unknown-mode`, 'This mode was closed.'] as const)
          : ![...ticket.regions.keys()].some((r) => regions.has(r) && mode.regions.includes(r))
            ? (['unknown-region', 'This region was closed.'] as const)
            : this.refusal(mode, ticket);
        if (!refusal) continue;
        this.leaveQueue(ticket.peer);
        this.error(ticket.peer, ...refusal);
      }
    }
    this.openQueues();
  }

  private openQueues(): void {
    for (const [game, modes] of this.config.games ?? [])
      for (const name of modes?.keys() ?? []) this.queueOf(game, name);
  }

  private modeOf(game: string, name: string): Mode | undefined {
    const { games, anyMode } = this.config;
    if (!games) return anyMode;
    if (!games.has(game)) return undefined;
    const modes = games.get(game);
    return modes ? modes.get(name) : anyMode;
  }

  private queueOf(game: string, name: string): Queue | undefined {
    const key = keyOf(game, name);
    const known = this.queues.get(key);
    if (known) return known;
    const mode = this.modeOf(game, name);
    if (!mode) return undefined;
    const counters = { matches: 0, failed: 0, timeouts: 0, cancelled: 0 };
    const queue: Queue = { game, name, mode, tickets: new Set(), waits: [], ...counters };
    this.queues.set(key, queue);
    return queue;
  }

  /** Totals for the health endpoint. */
  stats(): { peers: number; waiting: number; matches: number } {
    let waiting = 0;
    for (const queue of this.queues.values()) waiting += count(queue);
    return { peers: this.peers.size, waiting, matches: this.made };
  }

  /** Counters of each mode, to watch the queues and tune them. */
  modeStats(): ModeStats[] {
    const now = this.now();
    return [...this.queues.values()].map((queue) => {
      const waits = [...queue.waits].sort((a, b) => a - b);
      const at = (share: number) =>
        Math.round(waits[Math.min(waits.length - 1, Math.floor(waits.length * share))] ?? 0);
      let since = now;
      for (const ticket of queue.tickets) since = Math.min(since, ticket.since);
      const { game, name, matches, failed, timeouts, cancelled } = queue;
      return {
        game,
        mode: name,
        waiting: count(queue),
        longestWait: Math.round((now - since) / 1000),
        medianWait: at(0.5),
        p90Wait: at(0.9),
        matches,
        failed,
        timeouts,
        cancelled,
      };
    });
  }

  /** Registers a new client. */
  connect(connection: Connection): PeerHandle {
    const peer: Peer = {
      connection,
      state: 'new',
      game: '',
      player: '',
      known: {},
      ticket: undefined,
      queue: undefined,
      match: undefined,
      tokens: this.limits.burst,
      refilled: this.now(),
    };
    if (this.peers.size >= this.limits.connections) {
      this.error(peer, 'busy', 'The matchmaker is full; try again later.');
      connection.close(1013, 'server full');
      return { receive() {}, close() {} };
    }
    this.peers.add(peer);
    return { receive: (data) => this.receive(peer, data), close: () => this.drop(peer) };
  }

  private send(peer: Peer, message: MatchmakingMessage): void {
    if (peer.state !== 'closed') peer.connection.send(JSON.stringify(message));
  }

  private error(peer: Peer, code: MatchmakingErrorCode, message: string, wait?: number): void {
    this.send(peer, { t: 'error', code, message, ...(wait !== undefined && { wait }) });
  }

  private drop(peer: Peer): void {
    if (peer.state === 'closed') return;
    this.quit(peer);
    peer.state = 'closed';
    this.peers.delete(peer);
    const key = keyOf(peer.game, peer.player);
    if (this.players.get(key) === peer) this.players.delete(key);
  }

  private kick(peer: Peer, code: MatchmakingErrorCode, message: string): void {
    this.error(peer, code, message);
    this.drop(peer);
    peer.connection.close(1008, code);
  }

  private allowed(peer: Peer): boolean {
    const { burst, messagesPerSecond } = this.limits;
    const now = this.now();
    const earned = (Math.max(0, now - peer.refilled) / 1000) * messagesPerSecond;
    peer.tokens = Math.min(burst, peer.tokens + earned);
    peer.refilled = now;
    return --peer.tokens >= 0;
  }

  private receive(peer: Peer, raw: string): void {
    if (peer.state === 'closed') return;
    if (!this.allowed(peer)) return this.kick(peer, 'rate-limit', 'Too many messages.');
    let message: MatchmakingRequest;
    try {
      message = JSON.parse(raw) as MatchmakingRequest;
    } catch {
      return this.error(peer, 'bad-request', 'Messages must be JSON.');
    }
    if (!isRecord(message) || typeof message.t !== 'string')
      return this.error(peer, 'bad-request', 'A message needs a string field "t".');
    if (message.t === 'hello') return void this.hello(peer, message);
    if (peer.state === 'report' && message.t === 'result') return this.result(peer, message);
    if (peer.state !== 'ready')
      return this.error(peer, 'bad-request', 'Send "hello" and wait for the answer first.');
    switch (message.t) {
      case 'queue':
        return this.enter(peer, message);
      case 'cancel':
        this.quit(peer);
        return this.send(peer, { t: 'cancelled' });
      case 'accept':
        return this.accept(peer);
      case 'started':
        return this.started(peer);
      case 'requeue':
        return this.requeue(peer);
      default:
        return this.error(peer, 'bad-request', 'Unknown message type.');
    }
  }

  private async hello(
    peer: Peer,
    message: Extract<MatchmakingRequest, { t: 'hello' }>,
  ): Promise<void> {
    if (peer.state !== 'new') return this.error(peer, 'bad-request', '"hello" was already sent.');
    if (message.version !== MATCHMAKING_VERSION)
      return this.kick(
        peer,
        'version',
        `This matchmaker speaks protocol ${MATCHMAKING_VERSION}: update the server or the game so both use the same @blacklight/net version.`,
      );
    const { game, player, token } = message;
    const { games } = this.config;
    if (!isName(game) || (games && !games.has(game)))
      return this.kick(peer, 'unknown-game', 'This matchmaker is not set up for this game.');
    if (!isName(player))
      return this.kick(peer, 'bad-request', `A player id has 1 to ${MAX_ID_LENGTH} characters.`);
    if (token !== undefined && (typeof token !== 'string' || token.length > 8192))
      return this.kick(peer, 'bad-request', 'The token is not valid.');
    peer.state = 'checking';
    if (this.options.verify) {
      const answer = await this.options.verify({ game, player, token }).catch(() => false);
      // It may have disconnected meanwhile.
      if ((peer.state as Peer['state']) === 'closed') return;
      if (answer === false)
        return this.kick(peer, 'refused', 'The server does not recognise this player.');
      if (isRecord(answer)) {
        if (isRating(answer.rating)) peer.known.rating = answer.rating;
        if (isRating(answer.played)) peer.known.played = answer.played;
      }
    }
    peer.game = game;
    peer.player = player;
    if (message.report === true) peer.state = 'report';
    else {
      const key = keyOf(game, player);
      const other = this.players.get(key);
      if (other) this.kick(other, 'refused', 'This player connected again from elsewhere.');
      this.players.set(key, peer);
      peer.state = 'ready';
    }
    this.send(peer, {
      t: 'welcome',
      version: MATCHMAKING_VERSION,
      regions: Object.fromEntries(this.config.regions),
    });
  }

  private enter(peer: Peer, message: Extract<MatchmakingRequest, { t: 'queue' }>): void {
    const bad = (code: MatchmakingErrorCode, text: string) => this.error(peer, code, text);
    const { mode: name, party, regions, rating, played, roles } = message;
    const wait = this.penaltyOf(peer);
    if (wait > 0)
      return this.error(peer, 'penalty', `Left a match before: wait ${wait} seconds.`, wait);
    // Checked before a queue exists: a server open to any mode must not keep one per typo.
    const mode = isName(name) ? this.modeOf(peer.game, name) : undefined;
    if (!mode) return bad('unknown-mode', 'This game has no such mode here.');
    const known =
      isRecord(regions) &&
      Object.keys(regions).length > 0 &&
      Object.entries(regions).every(
        ([region, ms]) =>
          this.config.regions.has(region) && typeof ms === 'number' && ms >= 0 && ms <= 60_000,
      );
    if (!known || !Object.keys(regions).some((region) => mode.regions.includes(region)))
      return bad('unknown-region', `Regions of this mode: ${mode.regions.join(', ')}.`);
    if (rating !== undefined && !isRating(rating))
      return bad('bad-request', 'The rating must be a number.');
    if (played !== undefined && !(isRating(played) && played >= 0))
      return bad('bad-request', '`played` must be a number of matches.');
    const attributes = attributesOf(message.attributes);
    if (!attributes)
      return bad('bad-request', 'Attributes are up to 16 short texts, numbers or booleans.');
    if (typeof party !== 'number' || !Number.isInteger(party))
      return bad('party-size', 'The size of a party is a whole number.');
    const entry = {
      peer,
      player: peer.player,
      party,
      rating: peer.known.rating ?? rating ?? mode.rating.start,
      played: peer.known.played ?? played ?? 0,
      regions: new Map(Object.entries(regions)),
      roles,
      attributes,
      since: this.now(),
      front: false,
    };
    const refusal = this.refusal(mode, entry);
    if (refusal) return bad(...refusal);
    this.quit(peer);
    this.place(peer, this.queueOf(peer.game, name)!, entry);
  }

  /** Why a mode does not take a party, `undefined` when it does. */
  private refusal(
    mode: Mode,
    ticket: Pick<Ticket, 'party' | 'regions' | 'roles'>,
  ): readonly [MatchmakingErrorCode, string] | undefined {
    const { min, max } = mode.party;
    if (ticket.party < min || ticket.party > max)
      return [
        'party-size',
        min === max
          ? `Parties of this mode have ${min} player${min > 1 ? 's' : ''}.`
          : `Parties of this mode have ${min} to ${max} players.`,
      ];
    const close = mode.regions.some((r) => (ticket.regions.get(r) ?? Infinity) <= mode.maxLatency);
    if (!close)
      return ['latency', `Every region of this mode is farther than ${mode.maxLatency} ms.`];
    const { roles } = ticket;
    if (roles === undefined) return undefined;
    const names = mode.roles?.map(([role]) => role) ?? [];
    const good =
      mode.roles !== undefined &&
      Array.isArray(roles) &&
      roles.length === ticket.party &&
      roles.every(
        (own) =>
          Array.isArray(own) &&
          own.length > 0 &&
          own.length <= names.length &&
          own.every((role) => names.includes(role)),
      );
    if (good) return undefined;
    return [
      'roles',
      mode.roles
        ? `Give each player of the party the roles they accept, among: ${names.join(', ')}.`
        : 'This mode has no roles.',
    ];
  }

  private place(peer: Peer, queue: Queue, ticket: Queued): void {
    peer.ticket = ticket;
    peer.queue = queue;
    // A reload may have closed and opened the queue again.
    this.queues.set(keyOf(queue.game, queue.name), queue);
    queue.tickets.add(ticket);
    this.status(ticket, queue);
  }

  /** A match fell through because of somebody else. */
  private requeue(peer: Peer): void {
    const { ticket, queue } = peer;
    if (!ticket || !queue) return this.error(peer, 'bad-request', 'You were not in a match.');
    if (queue.tickets.has(ticket)) return;
    if (peer.match) this.breakMatch(peer.match, peer);
    this.back(peer, ticket, queue);
  }

  private back(peer: Peer, ticket: Queued, queue: Queue): void {
    const mode = this.modeOf(queue.game, queue.name);
    if (!mode) return this.error(peer, 'unknown-mode', 'This mode was closed.');
    if (mode.afterFailure === 'back') ticket.since = this.now();
    ticket.front = mode.afterFailure === 'front';
    this.place(peer, this.queueOf(queue.game, queue.name)!, ticket);
  }

  /** Leaves by choice: the queue, or a match that then falls through. */
  private quit(peer: Peer): void {
    const { match, queue, ticket } = peer;
    if (match) {
      this.punish(peer, match.queue.mode);
      this.breakMatch(match, peer);
    } else if (queue && ticket && queue.tickets.has(ticket)) queue.cancelled++;
    this.leaveQueue(peer);
  }

  private leaveQueue(peer: Peer): void {
    const { queue, ticket } = peer;
    peer.ticket = undefined;
    peer.queue = undefined;
    if (queue && ticket) queue.tickets.delete(ticket);
    if (queue) this.closeEmpty(queue);
  }

  /** Queues of modes the configuration does not name exist only while somebody is in them. */
  private closeEmpty(queue: Queue): void {
    const named = this.config.games?.get(queue.game)?.has(queue.name);
    if (!named && queue.tickets.size === 0) this.queues.delete(keyOf(queue.game, queue.name));
  }

  /** Ends a match that has not begun; `leaver` is on its way out. */
  private breakMatch(match: Match, leaver: Peer): void {
    this.matches.delete(match);
    this.played.delete(match.room);
    match.queue.failed++;
    const { accepting, peers } = match;
    for (const peer of peers) peer.match = undefined;
    for (const peer of peers) {
      if (peer === leaver) continue;
      // Nobody is on the relay yet while accepting: back in the queue at once. Later, the client
      // says when it has left the room.
      if (accepting) this.back(peer, peer.ticket!, match.queue);
      else this.send(peer, { t: 'player-left' });
    }
  }

  private penaltyOf(peer: Peer): number {
    const penalty = this.penalties.get(keyOf(peer.game, peer.player));
    return penalty ? Math.max(0, Math.ceil((penalty.until - this.now()) / 1000)) : 0;
  }

  private punish(peer: Peer, mode: Mode): void {
    if (!mode.penalty) return;
    const { seconds, times, max, forget } = mode.penalty;
    const now = this.now();
    const key = keyOf(peer.game, peer.player);
    const before = this.penalties.get(key);
    const length = Math.min(max, before && before.forget > now ? before.next : seconds);
    const until = now + length * 1000;
    this.penalties.set(key, { until, next: length * times, forget: until + forget * 1000 });
  }

  private status(ticket: Queued, queue: Queue): void {
    const waited = (this.now() - ticket.since) / 1000;
    const range = queue.mode.skill?.(waited) ?? Infinity;
    this.send(ticket.peer, {
      t: 'queued',
      waited: Math.round(waited),
      waiting: count(queue),
      range: Number.isFinite(range) ? Math.round(range) : null,
      left: Math.max(0, Math.ceil(queue.mode.timeout - waited)),
    });
  }

  /** Makes matches, ends searches that lasted too long, sends the status to who waits. */
  tick(): void {
    const now = this.now();
    for (const match of this.matches)
      if (match.accepting && now >= match.deadline) this.late(match);
    const tell = now - this.lastStatus >= STATUS_EVERY;
    if (tell) this.lastStatus = now;
    for (const queue of [...this.queues.values()]) {
      if (queue.tickets.size === 0) continue;
      const groups = makeGroups([...queue.tickets], {
        mode: queue.mode,
        name: queue.name,
        now,
        met: (a, b) => this.met(queue.game, a, b, now),
        onRuleError: (error) => this.options.log?.(`the rule of "${queue.name}" failed: ${error}`),
      });
      for (const group of groups) this.make(queue, group);
      for (const ticket of queue.tickets) {
        if (now - ticket.since >= queue.mode.timeout * 1000) {
          queue.timeouts++;
          this.leaveQueue(ticket.peer);
          this.send(ticket.peer, { t: 'timeout' });
        } else if (tell) this.status(ticket, queue);
      }
      this.closeEmpty(queue);
    }
    if (now - this.lastClean >= 60_000) this.clean(now);
  }

  private make(queue: Queue, group: Group<Queued>): void {
    const now = this.now();
    for (const ticket of group.tickets) {
      queue.tickets.delete(ticket);
      queue.waits.push((now - ticket.since) / 1000);
    }
    queue.waits.splice(0, queue.waits.length - WAITS_KEPT);
    queue.matches++;
    this.made++;
    const match: Match = {
      queue,
      group,
      peers: new Set(group.tickets.map((ticket) => ticket.peer)),
      accepting: queue.mode.accept !== undefined,
      accepted: new Set(),
      deadline: now + (queue.mode.accept ?? 0) * 1000,
      // 128 random bits: the room cannot be guessed by somebody who was not invited.
      room: `m-${randomBytes(16).toString('base64url')}`,
    };
    this.matches.add(match);
    for (const peer of match.peers) peer.match = match;
    this.options.log?.(
      `match made: ${group.players} players, ${group.bots.length} bots, ${group.region}`,
    );
    if (match.accepting) this.propose(match);
    else this.found(match);
  }

  private propose(match: Match): void {
    let accepted = 0;
    for (const peer of match.accepted) accepted += peer.ticket!.party;
    const left = Math.max(0, Math.ceil((match.deadline - this.now()) / 1000));
    const { players, bots } = match.group;
    for (const peer of match.peers)
      this.send(peer, { t: 'proposal', players, bots: bots.length, accepted, left });
  }

  private accept(peer: Peer): void {
    const match = peer.match;
    // Too late, or twice: the next message says what happens.
    if (!match?.accepting || match.accepted.has(peer)) return;
    match.accepted.add(peer);
    if (match.accepted.size < match.peers.size) return this.propose(match);
    match.accepting = false;
    this.found(match);
  }

  /** Time is up: those who did not answer are out, the others look again. */
  private late(match: Match): void {
    const silent = [...match.peers].filter((peer) => !match.accepted.has(peer));
    for (const peer of silent) {
      this.punish(peer, match.queue.mode);
      match.peers.delete(peer);
      peer.match = undefined;
      this.leaveQueue(peer);
      this.error(peer, 'not-accepted', 'The match was not accepted in time.');
    }
    this.breakMatch(match, silent[0]!);
  }

  private found(match: Match): void {
    const { group, queue, room } = match;
    const { tickets, teams, roles, region, players, bots } = group;
    tickets.forEach((ticket, party) =>
      this.send(ticket.peer, {
        t: 'found',
        match: {
          room,
          relay: this.config.regions.get(region) ?? '',
          region,
          mode: queue.name,
          players,
          bots,
          party,
          ...(teams && { teams }),
          ...(roles && { roles }),
        },
      }),
    );
    if (!queue.mode.skill || tickets.length < 2) return;
    this.played.set(room, {
      queue,
      mode: queue.mode,
      players: tickets.map((ticket) => ticket.player),
      ratings: tickets.map((ticket) => ticket.rating),
      played: tickets.map((ticket) => ticket.played),
      teams: queue.mode.party.together === 'team' ? teams?.map((own) => own[0]!) : undefined,
      reports: new Map(),
      until: this.now() + RESULT_WITHIN,
    });
  }

  private started(peer: Peer): void {
    const match = peer.match;
    if (!match || match.accepting) return;
    const { recent } = match.queue.mode;
    if (recent.opponents !== 'ignore') this.remember(match, peer, recent.minutes);
    match.peers.delete(peer);
    if (match.peers.size === 0) this.matches.delete(match);
    peer.match = undefined;
    peer.ticket = undefined;
    peer.queue = undefined;
    this.closeEmpty(match.queue);
  }

  private remember(match: Match, peer: Peer, minutes: number): void {
    const until = this.now() + minutes * 60_000;
    const key = keyOf(peer.game, peer.player);
    const list = this.meetings.get(key) ?? [];
    for (const ticket of match.group.tickets)
      if (ticket.player !== peer.player) list.push({ other: ticket.player, until });
    this.meetings.set(key, list.slice(-64));
  }

  private met(game: string, a: string, b: string, now: number): number {
    const list = this.meetings.get(keyOf(game, a));
    return list?.filter((m) => m.other === b && m.until > now).length ?? 0;
  }

  private clean(now: number): void {
    this.lastClean = now;
    for (const [key, list] of this.meetings) {
      const kept = list.filter((m) => m.until > now);
      if (kept.length > 0) this.meetings.set(key, kept);
      else this.meetings.delete(key);
    }
    for (const [key, p] of this.penalties) if (p.forget <= now) this.penalties.delete(key);
    for (const [room, p] of this.played) if (p.until <= now) this.played.delete(room);
  }

  /** A party says how the match ended. More than half of the parties must say the same. */
  private result(peer: Peer, message: Extract<MatchmakingRequest, { t: 'result' }>): void {
    const match = typeof message.match === 'string' ? this.played.get(message.match) : undefined;
    const party = match?.queue.game === peer.game ? match.players.indexOf(peer.player) : -1;
    // The same answer whether the match is unknown or somebody else's.
    if (!match || party < 0)
      return this.error(peer, 'bad-request', 'No such match to rate: it is unknown, rated or old.');
    const { places } = message;
    const count = match.players.length;
    const good =
      Array.isArray(places) &&
      places.length === count &&
      places.every((p) => Number.isInteger(p) && p >= 1 && p <= count);
    if (!good)
      return this.error(peer, 'bad-request', `A result has the place of each of ${count} parties.`);
    const own = JSON.stringify(places);
    match.reports.set(party, { places: own, peer });
    const same = [...match.reports.values()].filter((report) => report.places === own).length;
    if (same * 2 > count) this.rate(message.match, match, places);
  }

  private rate(room: string, match: Played, places: number[]): void {
    this.played.delete(room);
    const { mode, queue, ratings, played, teams } = match;
    let after: readonly number[];
    try {
      const rated = { mode: queue.name, ratings, places, played, teams };
      after = mode.rate ? mode.rate(rated) : defaultRate(rated, mode.rating);
      if (!Array.isArray(after) || after.length !== ratings.length || !after.every(isRating))
        throw new Error('it must return one number per party');
    } catch (error) {
      this.options.log?.(`the rating update of "${queue.name}" failed: ${String(error)}`);
      for (const { peer } of match.reports.values())
        this.error(peer, 'bad-request', 'The server could not rate this match.');
      return;
    }
    const parties = match.players.map((player, i) => ({
      player,
      place: places[i]!,
      before: ratings[i]!,
      rating: Math.max(mode.rating.floor, after[i]!),
      played: played[i]! + 1,
    }));
    for (const [i, { peer }] of match.reports) {
      const { rating, played: count } = parties[i]!;
      this.send(peer, { t: 'rated', rating, played: count });
    }
    this.options.onRated?.({ game: queue.game, mode: queue.name, parties });
  }
}

function count(queue: Queue): number {
  let players = 0;
  for (const ticket of queue.tickets) players += ticket.party;
  return players;
}

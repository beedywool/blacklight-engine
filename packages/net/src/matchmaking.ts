import { EventBus } from '@blacklight/core';
import {
  DEFAULT_MATCHMAKER_PORT,
  DEFAULT_RELAY_PORT,
  MATCHMAKING_VERSION,
  type FoundMatch,
  type MatchmakingErrorCode,
  type MatchmakingMessage,
  type MatchmakingRequest,
  type PartyAttributes,
  type RoomState,
} from './protocol';
import { RelayClient, RelayError, relayUrl } from './relay-client';
import type { OnlineMatch } from './transport';

/**
 * Why a search ended without a match, thrown by {@link MatchSearch.result}. Branch on `code`:
 * `'cancelled'` needs no message, `'timeout'` deserves "nobody was found".
 *
 * @example
 * ```ts
 * try {
 *   const { match } = await search.result;
 *   this.goto('arena', { match });
 * } catch (error) {
 *   if (error instanceof MatchmakingError && error.code === 'timeout') toast('Nobody was found.');
 * }
 * ```
 */
export class MatchmakingError extends Error {
  constructor(
    /**
     * A code of the server, or: `'cancelled'` by the player, `'timeout'` nobody suitable came,
     * `'closed'` the server cannot be reached, `'relay'` the relay of the match cannot be reached,
     * `'left'` a friend's match fell through ({@link joinMatch}).
     */
    readonly code: MatchmakingErrorCode | 'cancelled' | 'timeout' | 'closed' | 'relay' | 'left',
    message: string,
    /** Seconds before another search is accepted (`'penalty'`). */
    readonly wait?: number,
  ) {
    super(message);
    this.name = 'MatchmakingError';
  }
}

/** What a search is doing. */
export interface SearchStatus {
  /**
   * `connecting` to the server, `searching` in the queue, `accepting` a match is proposed and waits
   * for {@link MatchSearch.accept}, `joining` the other players in the relay room, `done` the match
   * begins, `failed` (see `error`).
   */
  phase: 'connecting' | 'searching' | 'accepting' | 'joining' | 'done' | 'failed';
  /** Seconds since the search began. */
  waited: number;
  /** Players waiting for the same mode (`searching`). */
  waiting: number;
  /** Players of the match who have accepted (`accepting`) or arrived (`joining`). */
  arrived: number;
  /** Players of the match, 0 while there is none. */
  players: number;
  /** Bots the match will have. */
  bots: number;
  /** This party has accepted the match proposed. */
  accepted: boolean;
  /** Seconds before the search gives up, or to accept the match. */
  left: number | undefined;
  /** Why it failed. */
  error: MatchmakingError | undefined;
}

/** Events of {@link MatchSearch.events}. */
export interface MatchSearchEvents {
  /** Something changed, or a second went by: draw the waiting screen again. */
  status: SearchStatus;
  /**
   * A match is found. Send it to the friends who come along (the data of your party's relay room):
   * they enter it with {@link joinMatch}. It may fall through and another one come.
   */
  found: FoundMatch;
}

/** A match that begins. */
export interface MatchResult {
  /** Give it to the scene: `this.goto('arena', { match })`. */
  match: OnlineMatch;
  /** The connection to the relay; close it when the match is over. */
  relay: RelayClient;
  /** Team of each player number, from 0, then of each bot: `teams[number - 1]`. In a mode with teams. */
  teams?: number[];
  /** Role of each player number, then of each bot. In a mode with roles. */
  roles?: string[];
  /** Bots to add; they have the numbers after the last player. */
  bots: number;
}

/** Rating after a match, see {@link SearchResult.report}. */
export interface MatchRating {
  /** The new rating. */
  rating: number;
  /** Matches counted in it. */
  played: number;
}

/** A match found by {@link findMatch}. */
export interface SearchResult extends MatchResult {
  /**
   * Says how the match ended: the place of each player number, 1 for the winner, the same place for
   * a team or a draw. When more than half of the parties say the same, resolves with your new
   * rating, to keep for the next search. `undefined` when they do not within a minute, or when the
   * mode has no ratings.
   */
  report(places: readonly number[]): Promise<MatchRating | undefined>;
}

/** Options of {@link joinMatch}. */
export interface JoinMatchOptions {
  /** Game id: `game.config.id`. */
  game: string;
  /** Name shown to the other players. */
  name: string;
  /** Local players on this machine. @defaultValue `1` */
  players?: number;
  /** Seconds everybody has to arrive. @defaultValue `20` */
  joinTimeout?: number;
}

/** Options of {@link findMatch}. */
export interface FindMatchOptions extends JoinMatchOptions {
  /** Id of the player: an account id, or a random one kept in `game.settings`. The server keeps it while connected and gives it to nobody. */
  player: string;
  /** Mode to play, as named in the server's configuration. */
  mode: string;
  /** Players on other machines who come along and follow with {@link joinMatch}. @defaultValue `0` */
  friends?: number;
  /** Skill of the party, to meet players of the same level: what {@link SearchResult.report} gave last time. */
  rating?: number;
  /** Rated matches played, from the same place: the first ones can move the rating faster. */
  played?: number;
  /** Regions accepted. @defaultValue all those of the server */
  regions?: readonly string[];
  /** Roles accepted, the preferred one first: by everybody in the party, or one list per player. */
  roles?: readonly string[] | readonly (readonly string[])[];
  /** Values for a rule of your own on the server: language, input device. Nothing personal. */
  attributes?: PartyAttributes;
  /** Access token, for a server that checks who connects. */
  token?: string;
}

/** Turns `host` or `host:port` into the address of a matchmaker. */
function matchmakerUrl(address: string): string {
  const bare = /^wss?:\/\//.test(address) || /:\d+$/.test(address);
  return relayUrl(bare ? address : `${address}:${DEFAULT_MATCHMAKER_PORT}`);
}

/** Address of the relay of a region; a server without regions has its relay on its own host. */
function relayOf(url: string, matchmaker: string): string {
  if (url) return url;
  const { protocol, hostname } = new URL(matchmaker);
  return `${protocol}//${hostname}:${DEFAULT_RELAY_PORT}`;
}

/**
 * Measures the latency to the relay of each region, in ms, and leaves out those that do not answer.
 * {@link findMatch} does it at the start of each search.
 *
 * @example
 * ```ts
 * await measureRegions({ eu: 'wss://relay-eu.example.com', us: 'wss://relay-us.example.com' });
 * // { eu: 24, us: 110 }
 * ```
 */
export async function measureRegions(
  regions: { [name: string]: string },
  timeout = 2000,
): Promise<{ [name: string]: number }> {
  const measured = await Promise.all(
    Object.entries(regions).map(
      ([name, url]) =>
        new Promise<[string, number]>((resolve) => {
          const socket = new WebSocket(url);
          let asked = 0;
          const end = (time: number) => {
            clearTimeout(timer);
            resolve([name, time]);
            socket.close();
          };
          const timer = setTimeout(() => end(Infinity), timeout);
          socket.addEventListener('open', () => {
            asked = performance.now();
            socket.send(JSON.stringify({ t: 'ping', id: 1 }));
          });
          // Any answer will do: the relay refuses a request before "hello", one round trip later.
          socket.addEventListener('message', () => end(Math.round(performance.now() - asked)));
          socket.addEventListener('close', () => end(Infinity));
          socket.addEventListener('error', () => end(Infinity));
        }),
    ),
  );
  return Object.fromEntries(measured.filter(([, time]) => time !== Infinity));
}

/** Party of each player number: members of the relay room carry it as their tag. */
function partiesOf(match: OnlineMatch, room: RoomState | undefined): number[] {
  return match.players.map((player) => {
    const tag = room?.members.find((member) => member.id === player.member)?.tag;
    if (tag === undefined)
      throw new MatchmakingError(
        'relay',
        'The relay does not say who is in which party: update it to the version of the game.',
      );
    return Number(tag);
  });
}

/** Team and role of each player number, then of the bots. */
function seatsOf(found: FoundMatch, parties: readonly number[]) {
  const { teams, roles, bots } = found;
  if (!teams) return {};
  const next = teams.map(() => 0);
  const seats = parties.map((party) => [party, next[party]!++] as const);
  return {
    teams: [...seats.map(([party, i]) => teams[party]![i]!), ...bots.map((bot) => bot.team!)],
    ...(roles && {
      roles: [...seats.map(([party, i]) => roles[party]![i]!), ...bots.map((bot) => bot.role!)],
    }),
  };
}

/** Place of each party, from the place of each player: the best of its players, counted again from 1. */
function partyPlaces(parties: readonly number[], places: readonly number[]): number[] {
  const best = Array.from({ length: Math.max(...parties) + 1 }, (_, party) =>
    Math.min(...places.filter((__, i) => parties[i] === party)),
  );
  return best.map((own) => 1 + best.filter((other) => other < own).length);
}

/** Tells the matchmaker how a match ended and waits for the others to say the same. */
function sendResult(
  url: string,
  { game, player, token }: FindMatchOptions,
  match: string,
  places: readonly number[],
): Promise<{ rating: number; played: number } | undefined> {
  return new Promise((resolve) => {
    const socket = new WebSocket(url);
    const send = (message: MatchmakingRequest) => socket.send(JSON.stringify(message));
    const timer = setTimeout(() => socket.close(), 60_000);
    socket.addEventListener('open', () =>
      send({
        t: 'hello',
        version: MATCHMAKING_VERSION,
        game,
        player,
        report: true,
        ...(token && { token }),
      }),
    );
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as MatchmakingMessage;
      if (message.t === 'welcome') return send({ t: 'result', match, places: [...places] });
      if (message.t === 'rated') resolve({ rating: message.rating, played: message.played });
      socket.close();
    });
    socket.addEventListener('close', () => {
      clearTimeout(timer);
      resolve(undefined);
    });
  });
}

/** `['a', 'b']` is for everybody in the party, `[['a'], ['b']]` for each. */
function rolesOf(roles: NonNullable<FindMatchOptions['roles']>, party: number): string[][] {
  if (roles.every((role) => typeof role === 'string'))
    return Array.from({ length: party }, () => [...roles] as string[]);
  return (roles as readonly (readonly string[])[]).map((own) => [...own]);
}

/** Enters the relay room of a match and waits for everybody. Rejects when somebody goes away. */
async function meet(
  found: FoundMatch,
  options: JoinMatchOptions,
  signal: AbortSignal,
  onArrived: (players: number) => void,
): Promise<{ result: MatchResult; parties: number[] }> {
  const left = (why: string) => new MatchmakingError('left', why);
  const relay = await RelayClient.connect(found.relay, {
    name: options.name,
    game: options.game,
  }).catch((error: unknown) => {
    throw new MatchmakingError(
      'relay',
      `The relay ${found.relay} of region "${found.region}" cannot be reached: ${String(error)}`,
    );
  });
  const stop: (() => void)[] = [];
  try {
    if (signal.aborted) throw left('The match was given up.');
    const match = await new Promise<OnlineMatch>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(left('Somebody did not arrive in time.')),
        (options.joinTimeout ?? 20) * 1000,
      );
      const abort = () => reject(left('The match was given up.'));
      signal.addEventListener('abort', abort);
      stop.push(
        () => clearTimeout(timer),
        () => signal.removeEventListener('abort', abort),
        relay.events.on('close', () => reject(left('The relay closed the connection.'))),
        relay.events.on('start', resolve),
      );
      let most = 0;
      let starting = false;
      const update = (room: RoomState) => {
        if (room.started) return;
        const arrived = room.members.reduce((n, m) => n + m.players, 0);
        if (arrived < most) return reject(left('Somebody left before the start.'));
        if (arrived !== most) onArrived((most = arrived));
        const ready = room.members.every((m) => m.ready || m.id === room.host);
        if (relay.member !== room.host || arrived < found.players || !ready || starting) return;
        starting = true;
        relay.start().catch(() => (starting = false));
      };
      stop.push(relay.events.on('room', update));
      relay
        .enterNamedRoom(found.room, {
          maxPlayers: found.players,
          maxSpectators: 0,
          players: options.players ?? 1,
          tag: String(found.party),
          data: { mode: found.mode },
        })
        .then(() => relay.setReady())
        .catch((error: unknown) =>
          reject(error instanceof RelayError ? left(error.message) : (error as Error)),
        );
    });
    const parties = partiesOf(match, relay.room);
    const result = { match, relay, bots: found.bots.length, ...seatsOf(found, parties) };
    return { result, parties };
  } catch (error) {
    relay.close();
    throw error;
  } finally {
    for (const end of stop) end();
  }
}

/**
 * Follows a friend into the match their {@link findMatch} found: they send you the `found` event's
 * match through the relay room of your party.
 *
 * @example
 * ```ts
 * party.events.on('room', async (room) => {
 *   const found = room.data.found as FoundMatch | undefined;
 *   if (!found) return;
 *   const { match } = await joinMatch(found, { game: game.config.id, name: 'Bo' });
 *   game.goto('arena', { match });
 * });
 * ```
 * @throws {@link MatchmakingError} `left` when the match falls through: wait for the next one.
 */
export async function joinMatch(
  found: FoundMatch,
  options: JoinMatchOptions,
): Promise<MatchResult> {
  return (await meet(found, options, new AbortController().signal, () => {})).result;
}

/**
 * A search for other players, started by {@link findMatch}. Show {@link MatchSearch.status} on a
 * waiting screen (`MatchmakingScreen` of `@blacklight/ui` does), and await {@link result}.
 *
 * @example
 * ```ts
 * const search = findMatch('wss://match.example.com', { game: id, player, name: 'Ana', mode: 'duel' });
 * search.events.on('status', ({ phase, waited }) => hud.show(phase, waited));
 * cancelButton.onclick = () => search.cancel();
 * const { match, relay } = await search.result;
 * ```
 */
export class MatchSearch {
  /** Progress, and matches found. */
  readonly events = new EventBus<MatchSearchEvents>();
  /** Resolves when the match begins; rejects with a {@link MatchmakingError}. */
  readonly result: Promise<SearchResult>;
  private current: SearchStatus = {
    phase: 'connecting',
    waited: 0,
    waiting: 0,
    arrived: 0,
    players: 0,
    bots: 0,
    accepted: false,
    left: undefined,
    error: undefined,
  };
  private readonly started = performance.now();
  private readonly clock: ReturnType<typeof setInterval>;
  private readonly url: string;
  private readonly socket: WebSocket;
  private resolve!: (result: SearchResult) => void;
  private reject!: (error: MatchmakingError) => void;
  private meeting: AbortController | undefined;
  private ended = false;

  /** @internal Use {@link findMatch}. */
  constructor(
    address: string,
    private readonly options: FindMatchOptions,
  ) {
    this.result = new Promise((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
    });
    // A waiting screen may be all that listens.
    this.result.catch(() => {});
    this.clock = setInterval(() => this.update({}), 1000);
    const url = (this.url = matchmakerUrl(address));
    this.socket = new WebSocket(url);
    this.socket.addEventListener('open', () => {
      const { game, player, token } = options;
      this.send({
        t: 'hello',
        version: MATCHMAKING_VERSION,
        game,
        player,
        ...(token && { token }),
      });
    });
    this.socket.addEventListener('message', (event) => void this.receive(String(event.data)));
    this.socket.addEventListener('close', () => {
      // In the relay room the others are there already: the match can still begin.
      if (!this.meeting)
        this.fail('closed', `The matchmaker at ${url} cannot be reached or closed the connection.`);
    });
  }

  /** @internal Given to a screen as a prop, Vue must not wrap it: it compares objects by identity. */
  get __v_skip(): boolean {
    return true;
  }

  /** What the search is doing now. */
  get status(): SearchStatus {
    return this.current;
  }

  /** Accepts the match proposed (`accepting`), in a mode where everybody must. Declining is {@link cancel}. */
  accept(): void {
    if (this.current.phase !== 'accepting' || this.current.accepted) return;
    this.send({ t: 'accept' });
    this.update({ accepted: true });
  }

  /** Leaves the queue, or the match that has not begun. Nothing happens once it has. */
  cancel(): void {
    if (this.ended) return;
    this.send({ t: 'cancel' });
    this.fail('cancelled', 'The search was cancelled.');
  }

  private send(message: MatchmakingRequest): void {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  private update(change: Partial<SearchStatus>): void {
    const waited = Math.floor((performance.now() - this.started) / 1000);
    this.current = { ...this.current, waited, ...change };
    this.events.emit('status', this.current);
  }

  private end(change: Partial<SearchStatus>): void {
    this.ended = true;
    clearInterval(this.clock);
    this.update(change);
    this.meeting?.abort();
    this.socket.close();
  }

  private fail(code: MatchmakingError['code'], message: string, wait?: number): void {
    if (this.ended) return;
    const error = new MatchmakingError(code, message, wait);
    this.end({ phase: 'failed', error });
    this.reject(error);
  }

  private async receive(text: string): Promise<void> {
    if (this.ended) return;
    let message: MatchmakingMessage;
    try {
      message = JSON.parse(text) as MatchmakingMessage;
    } catch {
      return;
    }
    switch (message.t) {
      case 'welcome':
        return this.enter(message.regions);
      case 'queued':
        return this.update({
          phase: 'searching',
          waiting: message.waiting,
          left: message.left,
          arrived: 0,
          players: 0,
          bots: 0,
          accepted: false,
        });
      case 'proposal':
        return this.update({
          phase: 'accepting',
          players: message.players,
          bots: message.bots,
          arrived: message.accepted,
          left: message.left,
        });
      case 'found':
        return this.meet(message.match);
      case 'player-left':
        return this.meeting?.abort();
      case 'timeout':
        return this.fail('timeout', 'Nobody suitable was found in time.');
      case 'error':
        return this.fail(message.code, message.message, message.wait);
    }
  }

  private async enter(all: { [name: string]: string }): Promise<void> {
    const { mode, rating, played, attributes, roles, friends = 0, players = 1 } = this.options;
    const names = this.options.regions ?? Object.keys(all);
    const unknown = names.find((name) => !(name in all));
    if (unknown !== undefined)
      return this.fail(
        'unknown-region',
        `The server has no region "${unknown}". It has: ${Object.keys(all).join(', ')}.`,
      );
    const regions = await measureRegions(
      Object.fromEntries(names.map((name) => [name, relayOf(all[name]!, this.url)])),
    );
    if (this.ended) return;
    if (Object.keys(regions).length === 0)
      return this.fail('relay', `No relay answers (${names.join(', ')}).`);
    const party = players + friends;
    this.send({
      t: 'queue',
      mode,
      party,
      regions,
      ...(rating !== undefined && { rating }),
      ...(played !== undefined && { played }),
      ...(attributes && { attributes }),
      ...(roles && { roles: rolesOf(roles, party) }),
    });
  }

  private async meet(wire: FoundMatch): Promise<void> {
    const found = { ...wire, relay: relayOf(wire.relay, this.url) };
    const meeting = (this.meeting = new AbortController());
    this.update({
      phase: 'joining',
      players: found.players,
      bots: found.bots.length,
      arrived: 0,
      left: undefined,
    });
    this.events.emit('found', found);
    try {
      const { result, parties } = await meet(found, this.options, meeting.signal, (arrived) =>
        this.update({ arrived }),
      );
      if (this.ended) return result.relay.close();
      this.send({ t: 'started' });
      this.end({ phase: 'done', arrived: found.players });
      this.resolve({
        ...result,
        report: async (places) => {
          const { length } = result.match.players;
          if (places.length < length)
            throw new Error(`report() needs the place of each of the ${length} players.`);
          return sendResult(this.url, this.options, found.room, partyPlaces(parties, places));
        },
      });
    } catch (error) {
      this.meeting = undefined;
      if (this.ended) return;
      // Its own connection to the relay is the problem: waiting again would spoil another match.
      if (error instanceof MatchmakingError && error.code === 'relay')
        return this.fail('relay', error.message);
      if (this.socket.readyState !== WebSocket.OPEN)
        return this.fail('closed', 'The matchmaker closed the connection.');
      this.send({ t: 'requeue' });
    }
  }
}

/**
 * Looks for players of the same mode, region and level on a matchmaking server you host
 * (`@blacklight/matchmaker`), then brings everybody into a relay room and starts the match. When a
 * player leaves before the start, the search goes on with the time already waited.
 *
 * @param address - `host`, `host:port` or a `wss://` address of the matchmaker.
 *
 * @example
 * ```ts
 * const search = findMatch('wss://match.example.com', {
 *   game: this.game.config.id,
 *   player: accountId,
 *   name: 'Ana',
 *   mode: 'duel',
 *   rating: 1240,
 * });
 * const choice = await this.ui.modal(MatchmakingScreen, { search });
 * if (choice === 'found') this.goto('arena', { match: (await search.result).match });
 * ```
 */
export function findMatch(address: string, options: FindMatchOptions): MatchSearch {
  return new MatchSearch(address, options);
}

import { EventBus } from '@blacklight/core';
import {
  DEFAULT_RELAY_PORT,
  MAX_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  type ClientMessage,
  type JsonValue,
  type LeaveReason,
  type RelayErrorCode,
  type RoomState,
  type RoomSummary,
  type ServerMessage,
  type StartInfo,
} from './protocol';
import type { OnlineMatch, Transport, Unlisten } from './transport';

/** Messages kept for a session that does not listen yet: later ones say again what they said. */
const EARLY_KEPT = 2000;

/**
 * A refusal or failure reported by the relay, thrown by the {@link RelayClient} methods. Branch on
 * `code` to show the player a useful message.
 *
 * @example
 * ```ts
 * try {
 *   await relay.joinRoom(code);
 * } catch (error) {
 *   if (error instanceof RelayError && error.code === 'room-not-found') showError('No such room.');
 *   else throw error;
 * }
 * ```
 */
export class RelayError extends Error {
  constructor(
    /** What went wrong: a relay error code, `'closed'` (connection lost) or `'timeout'`. */
    readonly code: RelayErrorCode | 'closed' | 'timeout',
    message: string,
  ) {
    super(message);
    this.name = 'RelayError';
  }
}

/** Events of a {@link RelayClient} (`relay.events`), to update a lobby screen. */
export interface RelayEvents {
  /** The room changed: someone joined, left, got ready, or the host changed. */
  room: RoomState;
  /** The host started the match. */
  start: OnlineMatch;
  /** This machine left the room (or the room closed). */
  leftRoom: {
    /** Why the relay took it out; absent when it left by itself or the room closed. */
    reason?: LeaveReason;
  };
  /** The host removed this machine from the room (`leftRoom` follows). */
  kicked: void;
  /** The host removed one of this machine's local players (0-based); the next ones move down. */
  kickedPlayer: number;
  /**
   * The connection dropped: the client reconnects by itself (with growing waits) and takes its place back in the
   * room and match, as long as the relay keeps it (`resumeMs` there). `close` follows when it gives up.
   */
  reconnecting: void;
  /** Back after a drop, in the same room as the same member; `room` (and `start` if a match runs) followed. */
  reconnected: void;
  /** The connection closed (for good: after `reconnecting`, when coming back failed). */
  close: {
    /** WebSocket close code. */
    code: number;
    /** Close reason sent by the server, often empty. */
    reason: string;
  };
}

/** Options of {@link RelayClient.connect}. */
export interface ConnectOptions {
  /** Player name shown in the lobby (1–32 characters). */
  name: string;
  /** Game id: rooms are listed per game. Use `game.config.id`. */
  game: string;
  /** Milliseconds to wait for the server. @defaultValue `8000` */
  timeout?: number;
  /**
   * Milliseconds to try coming back after a dropped connection, in a room (`0` never tries: `close` at once).
   * Match the relay's `resumeMs`. @defaultValue `10000`
   */
  reconnectMs?: number;
}

/** Options of {@link RelayClient.createRoom}. */
export interface CreateRoomOptions {
  /** A name players type to enter, used as the room's code; the relay makes a code without it. */
  name?: string;
  /** Player slots (1–8). @defaultValue `8` */
  maxPlayers?: number;
  /** Spectator places. @defaultValue `8` */
  maxSpectators?: number;
  /** Listed in the lobby (`listRooms`); private rooms are joined by code only. @defaultValue `false` */
  public?: boolean;
  /** Local players on this machine. @defaultValue `1` */
  players?: number;
  /** Short text shown to the others in {@link RoomMember.tag}: a team, a character. */
  tag?: string;
  /** Free data for the other members (mode, settings). */
  data?: { [key: string]: JsonValue };
  /** Display name shown in room lists (at most 32 characters); the code stays the way to join. */
  label?: string;
  /** A password the others need to join (at most 64 characters); the relay keeps only its hash. */
  password?: string;
}

/** Options of {@link RelayClient.joinRoom}. */
export interface JoinRoomOptions {
  /** Watch without playing; the only way to enter a started room. */
  spectator?: boolean;
  /** Local players on this machine. @defaultValue `1` */
  players?: number;
  /** Short text shown to the others in {@link RoomMember.tag}: a team, a character. */
  tag?: string;
  /** The room's password, when it is locked (`RoomSummary.locked`). */
  password?: string;
  /** A pass from a member ({@link RelayClient.createPass}): enters a locked room without its password. */
  pass?: string;
  /** A started room: enter as a spectator who plays from the next match instead of failing with `started`. */
  spectateIfStarted?: boolean;
}

/** A pass to a room, from {@link RelayClient.createPass}. */
export interface RoomPass {
  /** What `joinRoom` takes as {@link JoinRoomOptions.pass}: enters the room even when it is locked. */
  pass: string;
  /** When it stops working, in ms since the epoch (`Date.now()`): ten minutes after it was made. */
  expires: number;
}

/** Options of {@link RelayClient.listRooms}. */
export interface ListRoomsOptions {
  /** Rooms whose match runs too (`started: true`). @defaultValue `false` */
  started?: boolean;
}

/**
 * Turns `host`, `host:port` or a full URL into a WebSocket URL: the default port
 * ({@link DEFAULT_RELAY_PORT}) is added when missing, and `wss:` is used on an HTTPS page.
 *
 * @example
 * ```ts
 * relayUrl('192.168.1.20'); // 'ws://192.168.1.20:5360'
 * relayUrl('wss://relay.example.com'); // unchanged
 * ```
 */
export function relayUrl(address: string): string {
  if (/^wss?:\/\//.test(address)) return address;
  const secure = typeof location !== 'undefined' && location.protocol === 'https:';
  const withPort = /:\d+$/.test(address) ? address : `${address}:${DEFAULT_RELAY_PORT}`;
  return `${secure ? 'wss' : 'ws'}://${withPort}`;
}

/**
 * Connection to a relay server (NET-01): rooms with codes, a lobby of public rooms, ready
 * states, and the match transport once the host starts.
 *
 * @example
 * ```ts
 * const relay = await RelayClient.connect('wss://relay.example.com', { name: 'Ana', game: 'party' });
 * const room = await relay.createRoom({ maxPlayers: 4, public: true });
 * console.log('Room code', room.code);
 * relay.events.on('room', (room) => updateLobby(room));
 * const match = await relay.match(); // when the host calls relay.start()
 * ```
 */
export class RelayClient {
  /** Room changes, match start, leaving and closing. */
  readonly events = new EventBus<RelayEvents>();
  /** Current room, `undefined` outside rooms. */
  room: RoomState | undefined;
  /** This machine's member id in the room. */
  member: number | undefined;
  /** Last measured round trip in ms. */
  ping = 0;

  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (message: ServerMessage) => void; reject: (error: RelayError) => void }
  >();
  private readonly messageListeners = new Set<(data: Uint8Array, from: number) => void>();
  private readonly leaveListeners = new Set<(member: number) => void>();
  private started: OnlineMatch | undefined;
  /** What the others said since the start, until this machine's session listens (the game may load meanwhile). */
  private early: { from: number; data?: Uint8Array }[] | undefined;
  private matchWaiters = new Set<{
    resolve: (match: OnlineMatch) => void;
    reject: (error: unknown) => void;
  }>();
  /** The last match handed out: a start with this number again (repeated, or replayed) is ignored. */
  private lastMatch = 0;
  private pinger: ReturnType<typeof setInterval> | undefined;

  /** Secret of this connection's place on the relay, to resume it after a drop. */
  private token: string | undefined;
  /** `close()` was called: a closing connection is not a drop. */
  private closing = false;
  private reconnecting = false;

  private constructor(
    private socket: WebSocket,
    private readonly url: string,
    private readonly options: ConnectOptions,
  ) {
    this.listen(socket);
  }

  private listen(socket: WebSocket): void {
    socket.binaryType = 'arraybuffer';
    socket.addEventListener('message', (event) => {
      if (socket === this.socket) this.onMessage(event.data);
    });
    socket.addEventListener('close', (event) => {
      if (socket === this.socket) this.onClose(event.code, event.reason);
    });
  }

  /**
   * Connects and introduces this player.
   * @throws RelayError when the server cannot be reached, refuses the version or the name.
   */
  static connect(address: string, options: ConnectOptions): Promise<RelayClient> {
    const url = relayUrl(address);
    return new Promise((resolve, reject) => {
      let socket: WebSocket;
      try {
        socket = new WebSocket(url);
      } catch (error) {
        reject(new RelayError('closed', `Cannot open ${url}: ${String(error)}`));
        return;
      }
      const timer = setTimeout(() => {
        socket.close();
        reject(
          new RelayError(
            'timeout',
            `The relay at ${url} did not answer in ${options.timeout ?? 8000} ms. Check the address and that the server runs.`,
          ),
        );
      }, options.timeout ?? 8000);
      const fail = () => {
        clearTimeout(timer);
        reject(
          new RelayError(
            'closed',
            `Could not connect to the relay at ${url}. Check the address, the port (default ${DEFAULT_RELAY_PORT}) and the firewall.`,
          ),
        );
      };
      socket.addEventListener('error', fail, { once: true });
      socket.addEventListener('open', () => {
        socket.removeEventListener('error', fail);
        const client = new RelayClient(socket, url, options);
        const hello: ClientMessage = {
          t: 'hello',
          name: options.name,
          game: options.game,
          version: PROTOCOL_VERSION,
        };
        client.welcome = (error) => {
          clearTimeout(timer);
          if (error) reject(error);
          else {
            client.startPing();
            resolve(client);
          }
        };
        socket.send(JSON.stringify(hello));
      });
    });
  }

  private welcome: ((error?: RelayError, resumed?: boolean) => void) | undefined;

  private startPing(): void {
    // Measures latency and keeps proxies from closing an idle connection.
    this.pinger = setInterval(() => {
      const sent = performance.now();
      this.request({ t: 'ping', id: 0 })
        .then(() => (this.ping = performance.now() - sent))
        .catch(() => {});
    }, 5000);
  }

  private send(message: ClientMessage): void {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  private request(message: Extract<ClientMessage, { id: number }>): Promise<ServerMessage> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      if (this.socket.readyState !== WebSocket.OPEN) {
        reject(new RelayError('closed', 'The relay connection is closed; connect again.'));
        return;
      }
      this.pending.set(id, { resolve, reject });
      this.send({ ...message, id } as ClientMessage);
    });
  }

  private onMessage(data: unknown): void {
    if (data instanceof ArrayBuffer) {
      const bytes = new Uint8Array(data);
      if (bytes.length < 1) return;
      const payload = bytes.subarray(1);
      if (this.early && this.early.length < EARLY_KEPT)
        this.early.push({ from: bytes[0]!, data: payload });
      for (const listener of this.messageListeners) listener(payload, bytes[0]!);
      return;
    }
    let message: ServerMessage;
    try {
      message = JSON.parse(String(data)) as ServerMessage;
    } catch {
      return;
    }
    const re = 're' in message ? message.re : undefined;
    const waiting = re !== undefined ? this.pending.get(re) : undefined;
    if (waiting && re !== undefined) this.pending.delete(re);
    switch (message.t) {
      case 'welcome':
        this.token = message.token;
        this.welcome?.(undefined, message.resumed === true);
        this.welcome = undefined;
        return;
      case 'error': {
        const error = new RelayError(message.code, message.message);
        if (this.welcome) {
          this.welcome(error);
          this.welcome = undefined;
          this.socket.close();
        } else waiting?.reject(error);
        return;
      }
      case 'room':
        this.room = message.room;
        this.member = message.you;
        // The host ended the match: the next `match()` waits for the next start.
        if (!message.room.started) this.started = undefined;
        this.events.emit('room', message.room);
        break;
      case 'left-room':
        this.room = undefined;
        this.member = undefined;
        this.started = undefined;
        this.early = undefined;
        this.lastMatch = 0;
        this.dropMatchWaiters(new RelayError('not-in-room', 'Left the room before the match.'));
        if (message.reason === 'kicked') this.events.emit('kicked');
        this.events.emit('leftRoom', message.reason ? { reason: message.reason } : {});
        break;
      case 'kicked-player':
        this.events.emit('kickedPlayer', message.player);
        break;
      case 'start':
        this.onStart(message.start);
        break;
      case 'left':
        this.early?.push({ from: message.member });
        for (const listener of this.leaveListeners) listener(message.member);
        break;
    }
    waiting?.resolve(message);
  }

  private onStart(start: StartInfo): void {
    // Each match starts once: a repeated start message changes nothing.
    if (start.match <= this.lastMatch) return;
    this.lastMatch = start.match;
    this.early = [];
    const self = this.member!;
    const match: OnlineMatch = {
      id: start.match,
      seed: start.seed,
      players: start.players,
      spectators: start.spectators,
      self,
      local: start.players.filter((p) => p.member === self).map((p) => p.number),
      late: start.late,
      transport: this.transport(),
    };
    this.started = match;
    this.events.emit('start', match);
    const waiters = [...this.matchWaiters];
    this.matchWaiters.clear();
    for (const waiter of waiters) waiter.resolve(match);
  }

  private dropMatchWaiters(error: RelayError): void {
    const waiters = [...this.matchWaiters];
    this.matchWaiters.clear();
    for (const waiter of waiters) waiter.reject(error);
  }

  private transport(): Transport {
    const { early } = this;
    let hear: ((data: Uint8Array, from: number) => void) | undefined;
    return {
      send: (data, to = 0) => {
        if (data.length + 1 > MAX_MESSAGE_BYTES) {
          throw new RelayError(
            'bad-request',
            `Message of ${data.length} bytes is over the relay limit (${MAX_MESSAGE_BYTES - 1}).`,
          );
        }
        if (this.socket.readyState !== WebSocket.OPEN) return;
        const frame = new Uint8Array(data.length + 1);
        frame[0] = to;
        frame.set(data, 1);
        this.socket.send(frame);
      },
      onMessage: (listener): Unlisten => {
        this.messageListeners.add(listener);
        hear ??= listener;
        return () => this.messageListeners.delete(listener);
      },
      onLeave: (listener): Unlisten => {
        this.leaveListeners.add(listener);
        // In the order it came: a leave is dated by the inputs received before it.
        if (early && this.early === early) {
          this.early = undefined;
          for (const { from, data } of early) {
            if (data) hear?.(data, from);
            else listener(from);
          }
        }
        return () => this.leaveListeners.delete(listener);
      },
    };
  }

  private onClose(code: number, reason: string): void {
    clearInterval(this.pinger);
    for (const { reject } of this.pending.values())
      reject(new RelayError('closed', 'The relay connection closed before the answer.'));
    this.pending.clear();
    // A try at coming back that failed: the next try follows.
    if (this.reconnecting) {
      this.welcome?.(new RelayError('closed', 'The try to come back failed.'));
      this.welcome = undefined;
      return;
    }
    // A drop in a room: come back to it rather than lose it.
    const tries = this.options.reconnectMs ?? 10_000;
    if (
      !this.closing &&
      !this.welcome &&
      this.room &&
      this.token &&
      tries > 0 &&
      !this.reconnecting
    ) {
      void this.comeBack(tries, code, reason);
      return;
    }
    this.closed(code, reason);
  }

  private closed(code: number, reason: string): void {
    this.dropMatchWaiters(new RelayError('closed', 'The relay connection closed.'));
    this.welcome?.(
      new RelayError('closed', `The relay closed the connection (${code} ${reason}).`),
    );
    this.welcome = undefined;
    this.events.emit('close', { code, reason });
  }

  /** Creates a room and enters it as host. */
  async createRoom(options: CreateRoomOptions = {}): Promise<RoomState> {
    const answer = await this.request({ t: 'create', id: 0, ...options });
    return (answer as Extract<ServerMessage, { t: 'room' }>).room;
  }

  /**
   * Enters a room by its code (case-insensitive).
   * @throws RelayError `room-not-found`, `room-full`, or `started` (join as spectator instead).
   */
  async joinRoom(code: string, options: JoinRoomOptions = {}): Promise<RoomState> {
    const answer = await this.request({
      t: 'join',
      id: 0,
      code: code.trim(),
      ...options,
    });
    if (answer.t === 'start') return this.room!;
    return (answer as Extract<ServerMessage, { t: 'room' }>).room;
  }

  /**
   * Enters the room with this name, creating it (as host) when nobody has yet. Players only need to
   * type the same name; the name is then the room's `code`.
   * @throws RelayError `room-full` or `started`.
   */
  async enterNamedRoom(name: string, options: CreateRoomOptions = {}): Promise<RoomState> {
    const join = () => this.joinRoom(name, { players: options.players, tag: options.tag });
    try {
      return await join();
    } catch (error) {
      if (!(error instanceof RelayError) || error.code !== 'room-not-found') throw error;
    }
    try {
      return await this.createRoom({ ...options, name });
    } catch (error) {
      // Someone created it in between.
      if (error instanceof RelayError && error.code === 'room-taken') return join();
      throw error;
    }
  }

  /**
   * Host only: replaces the room's free data (the chosen mode, settings…). Every member gets it in
   * its next `room` event.
   * @throws RelayError `not-host`.
   */
  async setRoomData(data: { [key: string]: JsonValue }): Promise<RoomState> {
    const answer = await this.request({ t: 'data', id: 0, data });
    return (answer as Extract<ServerMessage, { t: 'room' }>).room;
  }

  /**
   * Host only: ends the match, so the room can start another one. Every member's room goes back to
   * not started, with nobody ready. `data` replaces the room's data, to tell the members what comes
   * next (a rematch, the lobby).
   * @throws RelayError `not-host`.
   */
  async endMatch(data?: { [key: string]: JsonValue }): Promise<RoomState> {
    const answer = await this.request(data ? { t: 'end', id: 0, data } : { t: 'end', id: 0 });
    return (answer as Extract<ServerMessage, { t: 'room' }>).room;
  }

  /**
   * Public rooms of this game that have not started (the lobby); with `started`, the running ones too.
   *
   * @example
   * ```ts
   * const rooms = await relay.listRooms({ started: true });
   * const open = rooms.filter((room) => !room.locked && room.players < room.maxPlayers);
   * ```
   */
  async listRooms(options: ListRoomsOptions = {}): Promise<RoomSummary[]> {
    const answer = await this.request(
      options.started ? { t: 'list', id: 0, started: true } : { t: 'list', id: 0 },
    );
    return (answer as Extract<ServerMessage, { t: 'rooms' }>).rooms;
  }

  /**
   * Marks this machine ready (or not), or only its local player `player` (0-based); the host can
   * start when every player is ready.
   */
  setReady(ready = true, player?: number): void {
    this.send(player === undefined ? { t: 'ready', ready } : { t: 'ready', ready, player });
  }

  /**
   * Changes how many local players this machine brings, between matches (a second player joins or leaves).
   * @throws RelayError `room-full` or `started`.
   */
  async setPlayers(players: number): Promise<RoomState> {
    const answer = await this.request({ t: 'players', id: 0, players });
    return (answer as Extract<ServerMessage, { t: 'room' }>).room;
  }

  /**
   * Host only: removes a member from the room, or only its local player `player` (0-based) when it has
   * several. The member gets the `kicked` (or `kickedPlayer`) event.
   * @throws RelayError `not-host`, `bad-request` (no such member).
   *
   * @example
   * ```ts
   * await relay.kick(member.id);
   * ```
   */
  async kick(member: number, player?: number): Promise<RoomState> {
    const answer = await this.request(
      player === undefined ? { t: 'kick', id: 0, member } : { t: 'kick', id: 0, member, player },
    );
    return (answer as Extract<ServerMessage, { t: 'room' }>).room;
  }

  /**
   * Host only: gives the host role to another player.
   * @throws RelayError `not-host`, `bad-request` (not a player of the room).
   */
  async makeHost(member: number): Promise<RoomState> {
    const answer = await this.request({ t: 'host', id: 0, member });
    return (answer as Extract<ServerMessage, { t: 'room' }>).room;
  }

  /**
   * Watches (`true`) or plays again (`false`). Back to playing during a match, this machine waits
   * (`RoomMember.waiting`) and plays from the next one.
   * @throws RelayError `room-full`, `started` (watching starts between matches), `bad-request` (the host).
   */
  async spectate(spectator: boolean, players?: number): Promise<RoomState> {
    const answer = await this.request(
      players === undefined
        ? { t: 'spectate', id: 0, spectator }
        : { t: 'spectate', id: 0, spectator, players },
    );
    return (answer as Extract<ServerMessage, { t: 'room' }>).room;
  }

  /**
   * A pass to this room for someone invited: with it, `joinRoom` enters a locked room without its
   * password. It works for ten minutes.
   *
   * @example
   * ```ts
   * const { pass } = await relay.createPass();
   * sendInvitation(friend, { code: relay.room!.code, pass });
   * ```
   */
  async createPass(): Promise<RoomPass> {
    const answer = (await this.request({ t: 'pass', id: 0 })) as Extract<
      ServerMessage,
      { t: 'pass' }
    >;
    return { pass: answer.pass, expires: answer.expires };
  }

  /**
   * Starts the match (host only); every member receives it through {@link match}.
   * @throws RelayError `not-host` or `not-ready` (with the names of players not ready).
   */
  async start(seed?: string): Promise<OnlineMatch> {
    await this.request(seed === undefined ? { t: 'start', id: 0 } : { t: 'start', id: 0, seed });
    return this.started!;
  }

  /**
   * Resolves when the host starts the match (at once if it already started). Each match comes once per
   * start, whatever repeats on the wire; compare {@link OnlineMatch.id} to hand it to one screen only.
   * @param options.signal - Stops waiting (a screen that closes): the promise rejects with the signal's reason
   *   and the waiter is gone, so a later start does not reach it.
   * @throws RelayError `not-in-room` when the member leaves the room first, `closed` when the connection does.
   */
  match(options: { signal?: AbortSignal } = {}): Promise<OnlineMatch> {
    if (this.started) return Promise.resolve(this.started);
    const { signal } = options;
    if (signal?.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
      const waiter = {
        resolve: (match: OnlineMatch) => {
          signal?.removeEventListener('abort', abort);
          resolve(match);
        },
        reject: (error: unknown) => {
          signal?.removeEventListener('abort', abort);
          reject(error);
        },
      };
      const abort = () => {
        this.matchWaiters.delete(waiter);
        reject(signal!.reason);
      };
      signal?.addEventListener('abort', abort, { once: true });
      this.matchWaiters.add(waiter);
    });
  }

  /** Leaves the room; the connection stays open for another one. */
  leave(): void {
    this.send({ t: 'leave' });
  }

  /** Closes the connection. */
  close(): void {
    this.closing = true;
    clearInterval(this.pinger);
    // Leaving on purpose: the relay need not keep the place for a comeback.
    if (this.room) this.send({ t: 'leave' });
    this.socket.close();
  }

  /**
   * Reconnects after a drop, waiting longer between tries (0.25 s, 0.5 s, 1 s, 2 s…) for `within` ms, and takes
   * this member's place back. A relay that forgot it (too late, or restarted) welcomes a new connection
   * outside any room: `leftRoom` then. Nothing works: `close`.
   */
  private async comeBack(within: number, code: number, reason: string): Promise<void> {
    this.reconnecting = true;
    this.events.emit('reconnecting');
    const until = Date.now() + within;
    let wait = 250;
    while (!this.closing && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, wait));
      wait = Math.min(wait * 2, 2000);
      const resumed = await this.tryResume(Math.max(500, until - Date.now()));
      if (resumed === undefined) continue;
      this.reconnecting = false;
      this.startPing();
      if (resumed) this.events.emit('reconnected');
      else {
        // The relay no longer had the place: connected, but out of the room.
        this.room = undefined;
        this.member = undefined;
        this.started = undefined;
        this.early = undefined;
        this.lastMatch = 0;
        this.dropMatchWaiters(
          new RelayError('not-in-room', 'The room was lost with the connection.'),
        );
        this.events.emit('leftRoom', {});
      }
      return;
    }
    this.reconnecting = false;
    this.dropMatchWaiters(new RelayError('closed', 'The relay connection closed.'));
    this.closed(code, reason);
  }

  /** One try: `true` resumed, `false` connected as someone new, `undefined` failed. */
  private tryResume(timeout: number): Promise<boolean | undefined> {
    return new Promise((resolve) => {
      let socket: WebSocket;
      try {
        socket = new WebSocket(this.url);
      } catch {
        resolve(undefined);
        return;
      }
      const timer = setTimeout(
        () => {
          socket.close();
          resolve(undefined);
        },
        Math.min(timeout, this.options.timeout ?? 8000),
      );
      socket.addEventListener(
        'error',
        () => {
          clearTimeout(timer);
          resolve(undefined);
        },
        { once: true },
      );
      socket.addEventListener('open', () => {
        this.socket = socket;
        this.listen(socket);
        this.welcome = (error, resumed) => {
          clearTimeout(timer);
          resolve(error ? undefined : resumed === true);
        };
        socket.send(
          JSON.stringify({
            t: 'hello',
            name: this.options.name,
            game: this.options.game,
            version: PROTOCOL_VERSION,
            ...(this.token && { resume: this.token }),
          } satisfies ClientMessage),
        );
      });
    });
  }
}

import { randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';
import {
  MAX_PLAYERS,
  PROTOCOL_VERSION,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  type ClientMessage,
  type JsonValue,
  type MatchPlayerInfo,
  type RelayErrorCode,
  type RoomState,
  type RoomSummary,
  type ServerMessage,
  type StartInfo,
} from '@blacklight/net/protocol';

/** One client connection, whatever carries it (WebSocket, or a fake in tests). */
export interface Connection {
  send(data: string | Uint8Array): void;
  close(code: number, reason: string): void;
}

/** Limits of a {@link RelayHub}. */
export interface HubOptions {
  /** Rooms open at once. @defaultValue `1000` */
  maxRooms?: number;
  /** Connections at once. @defaultValue `5000` */
  maxPeers?: number;
  /** Most spectators a room may allow. @defaultValue `32` */
  spectatorLimit?: number;
  /** Log lines (room created, started, closed). @defaultValue none */
  log?: (line: string) => void;
  /**
   * Machines with players (spectators left out) a room needs before its host may start: `2` keeps a public
   * game from starting a match alone, whatever its local players or the bots it brings. @defaultValue `1`
   */
  minMembersToStart?: number;
  /**
   * Milliseconds a member whose connection dropped keeps its place (its room, member id, match) for its client
   * to reconnect and resume; `0` removes it at once. @defaultValue `10000`
   */
  resumeMs?: number;
  /**
   * Milliseconds each playing machine has to send its first match message after a start; one that has not (its
   * page asleep, a load that never ends) leaves the room, so the others don't wait for it forever. `0` waits
   * without end. Only for games whose machines all send match messages. @defaultValue `0`
   */
  loadMs?: number;
}

interface Peer {
  connection: Connection;
  name: string;
  game: string;
  room: Room | undefined;
  member: number;
  players: number;
  spectator: boolean;
  ready: boolean;
  /** Ready flag of each local player (length `players`). */
  readyPlayers: boolean[];
  tag: string | undefined;
  /** A spectator waiting to play: its local players from the next match. */
  waiting: number;
  /** Local players before watching, to come back with. */
  lastPlayers: number;
  /** Secret to resume this peer from another connection (`hello` with `resume`). */
  token: string;
  /** Connection lost, its place kept until `awayTimer` runs out. */
  away: boolean;
  awayTimer: ReturnType<typeof setTimeout> | undefined;
  /** A connection that resumed another peer: everything it says goes to that one. */
  resumes: Peer | undefined;
}

interface Room {
  code: string;
  game: string;
  host: Peer;
  maxPlayers: number;
  maxSpectators: number;
  public: boolean;
  data: { [key: string]: JsonValue };
  members: Map<number, Peer>;
  nextMember: number;
  start: Omit<StartInfo, 'late'> | undefined;
  /** Playing members not heard from yet in the running match, while `loadMs` counts. */
  loading: Set<number>;
  loadTimer: ReturnType<typeof setTimeout> | undefined;
  /** Matches started in the room so far: the next start's number is one more. */
  matches: number;
  label: string;
  /** Salted scrypt hash of the password, `undefined` when the room has none. */
  password: { salt: Buffer; hash: Buffer } | undefined;
  /** Passes given to members (invitations), with their expiry time. */
  passes: Map<string, number>;
}

/** Handle of a connected client, returned by {@link RelayHub.connect}. */
export interface PeerHandle {
  /** A text (JSON) or binary frame arrived from the client. */
  receive(data: string | Uint8Array): void;
  /** The connection closed. */
  close(): void;
}

const NAME_LIMIT = 32;
const MAX_ROOM_NAME = 32;
const MAX_LABEL = 32;
const MAX_PASSWORD = 64;
/** How long a pass (an invitation) lets someone into a locked room. */
const PASS_MS = 10 * 60_000;
const MAX_PASSES = 64;
const MAX_TAG = 32;
const GAME_LIMIT = 64;

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function hashPassword(password: string, salt: Buffer): Buffer {
  return scryptSync(password, salt, 32);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Rooms, codes, lobby and message routing of the relay, independent of the network layer.
 * The relay never looks inside game messages: it forwards binary frames between members.
 *
 * @example
 * ```ts
 * const hub = new RelayHub();
 * const peer = hub.connect({ send: (d) => socket.send(d), close: (c, r) => socket.close(c, r) });
 * socket.on('message', (data, binary) => peer.receive(binary ? data : String(data)));
 * socket.on('close', () => peer.close());
 * ```
 */
export class RelayHub {
  readonly rooms = new Map<string, Room>();
  private readonly peers = new Set<Peer>();
  private readonly options: Required<HubOptions>;

  constructor(options: HubOptions = {}) {
    this.options = {
      maxRooms: options.maxRooms ?? 1000,
      maxPeers: options.maxPeers ?? 5000,
      spectatorLimit: options.spectatorLimit ?? 32,
      log: options.log ?? (() => {}),
      minMembersToStart: options.minMembersToStart ?? 1,
      resumeMs: options.resumeMs ?? 10_000,
      loadMs: options.loadMs ?? 0,
    };
  }

  /** Counts for the health endpoint and the desktop app. */
  stats(): { peers: number; rooms: number; started: number } {
    let started = 0;
    for (const room of this.rooms.values()) if (room.start) started++;
    return { peers: this.peers.size, rooms: this.rooms.size, started };
  }

  /** Registers a new client. */
  connect(connection: Connection): PeerHandle {
    const peer: Peer = {
      connection,
      name: '',
      game: '',
      room: undefined,
      member: 0,
      players: 0,
      spectator: false,
      ready: false,
      readyPlayers: [],
      tag: undefined,
      waiting: 0,
      lastPlayers: 1,
      token: randomBytes(16).toString('hex'),
      away: false,
      awayTimer: undefined,
      resumes: undefined,
    };
    if (this.peers.size >= this.options.maxPeers) {
      this.send(peer, {
        t: 'error',
        code: 'server-full',
        message: 'The relay is full; try again later.',
      });
      connection.close(1013, 'server full');
      return { receive: () => {}, close: () => {} };
    }
    this.peers.add(peer);
    return {
      receive: (data) => {
        const target = peer.resumes ?? peer;
        if (typeof data === 'string') this.text(target, data, peer);
        else this.binary(target, data);
      },
      close: () => this.dropped(peer.resumes ?? peer, connection),
    };
  }

  /** A connection closed: its member keeps its place a moment to resume, or goes. */
  private dropped(peer: Peer, connection: Connection): void {
    // An older connection of a peer that resumed since: nothing to do.
    if (peer.connection !== connection) return;
    if (!peer.room || this.options.resumeMs <= 0) return this.forget(peer);
    peer.away = true;
    clearTimeout(peer.awayTimer);
    peer.awayTimer = setTimeout(() => this.forget(peer), this.options.resumeMs);
    (peer.awayTimer as { unref?: () => void }).unref?.();
    this.options.log(
      `${peer.name} dropped from room ${peer.room.code}; waiting for it to come back`,
    );
    this.broadcastRoom(peer.room);
  }

  private forget(peer: Peer): void {
    clearTimeout(peer.awayTimer);
    peer.away = false;
    this.leaveRoom(peer, false);
    this.peers.delete(peer);
  }

  /** Takes an away (or not yet closed) peer's place back from a new connection. */
  private resume(fresh: Peer, token: string): boolean {
    const peer = [...this.peers].find((one) => one.token === token && one !== fresh);
    if (!peer || peer.game !== fresh.game) return false;
    clearTimeout(peer.awayTimer);
    const old = peer.connection;
    peer.connection = fresh.connection;
    peer.away = false;
    fresh.resumes = peer;
    this.peers.delete(fresh);
    if (old !== fresh.connection) old.close(4000, 'resumed elsewhere');
    this.send(peer, {
      t: 'welcome',
      server: 'blacklight-relay',
      version: PROTOCOL_VERSION,
      token: peer.token,
      resumed: true,
    });
    const room = peer.room;
    if (room) {
      this.options.log(`${peer.name} is back in room ${room.code}`);
      this.broadcastRoom(room);
      if (room.start) this.send(peer, { t: 'start', start: { ...room.start, late: false } });
    }
    return true;
  }

  private send(peer: Peer, message: ServerMessage): void {
    if (peer.away) return;
    peer.connection.send(JSON.stringify(message));
  }

  private error(peer: Peer, code: RelayErrorCode, message: string, re?: number): void {
    this.send(
      peer,
      re === undefined ? { t: 'error', code, message } : { t: 'error', re, code, message },
    );
  }

  private text(peer: Peer, raw: string, from: Peer = peer): void {
    let message: ClientMessage;
    try {
      message = JSON.parse(raw) as ClientMessage;
    } catch {
      return this.error(peer, 'bad-request', 'Messages must be JSON.');
    }
    if (!isRecord(message) || typeof message.t !== 'string')
      return this.error(peer, 'bad-request', 'A message needs a string field "t".');
    const re = 'id' in message && typeof message.id === 'number' ? message.id : undefined;
    if (message.t !== 'hello' && !peer.name)
      return this.error(peer, 'no-name', 'Send "hello" with a name and a game first.', re);
    switch (message.t) {
      case 'hello':
        return this.hello(from, message);
      case 'create':
        return this.create(peer, message, re);
      case 'join':
        return this.join(peer, message, re);
      case 'list':
        return this.send(peer, {
          t: 'rooms',
          re: re ?? 0,
          rooms: this.list(peer.game, message.started === true),
        });
      case 'leave':
        if (!peer.room) return this.error(peer, 'not-in-room', 'You are not in a room.');
        return this.leaveRoom(peer, true);
      case 'ready':
        if (!peer.room) return this.error(peer, 'not-in-room', 'You are not in a room.');
        this.setReady(peer, message.ready === true, message.player);
        return this.broadcastRoom(peer.room);
      case 'players':
        return this.setPlayers(peer, message, re);
      case 'kick':
        return this.kick(peer, message, re);
      case 'host':
        return this.transferHost(peer, message, re);
      case 'spectate':
        return this.spectate(peer, message, re);
      case 'pass':
        return this.pass(peer, re);
      case 'start':
        return this.start(peer, message, re);
      case 'data':
        return this.setData(peer, message, re);
      case 'end':
        return this.end(peer, message, re);
      case 'ping':
        return this.send(peer, { t: 'pong', re: re ?? 0 });
      default:
        return this.error(
          peer,
          'bad-request',
          `Unknown message type "${String((message as { t: unknown }).t)}".`,
          re,
        );
    }
  }

  private hello(peer: Peer, message: Extract<ClientMessage, { t: 'hello' }>): void {
    if (message.version !== PROTOCOL_VERSION) {
      return this.error(
        peer,
        'version',
        `This relay speaks protocol ${PROTOCOL_VERSION}, the game ${String(message.version)}. Update the relay or the game so both use the same @blacklight/net version.`,
      );
    }
    const name = typeof message.name === 'string' ? message.name.trim() : '';
    const game = typeof message.game === 'string' ? message.game.trim() : '';
    if (!name || name.length > NAME_LIMIT)
      return this.error(
        peer,
        'bad-request',
        `The player name must have 1 to ${NAME_LIMIT} characters.`,
      );
    if (!game || game.length > GAME_LIMIT)
      return this.error(
        peer,
        'bad-request',
        `The game id must have 1 to ${GAME_LIMIT} characters (use game.config.id).`,
      );
    peer.name = name;
    peer.game = game;
    if (typeof message.resume === 'string' && this.resume(peer, message.resume)) return;
    this.send(peer, {
      t: 'welcome',
      server: 'blacklight-relay',
      version: PROTOCOL_VERSION,
      token: peer.token,
    });
  }

  private newCode(): string {
    for (;;) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++)
        code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
      if (!this.rooms.has(code)) return code;
    }
  }

  private create(peer: Peer, message: Extract<ClientMessage, { t: 'create' }>, re?: number): void {
    if (peer.room)
      return this.error(peer, 'in-room', 'Leave your room before creating another one.', re);
    if (this.rooms.size >= this.options.maxRooms)
      return this.error(peer, 'server-full', 'The relay has no free room; try again later.', re);
    const maxPlayers = clampInt(message.maxPlayers, 1, MAX_PLAYERS, MAX_PLAYERS);
    const name =
      typeof message.name === 'string' ? message.name.trim().slice(0, MAX_ROOM_NAME) : '';
    if (name && this.rooms.has(name))
      return this.error(peer, 'room-taken', `A room is already named "${name}".`, re);
    const room: Room = {
      code: name || this.newCode(),
      game: peer.game,
      host: peer,
      maxPlayers,
      maxSpectators: clampInt(message.maxSpectators, 0, this.options.spectatorLimit, 8),
      public: message.public === true,
      data: isRecord(message.data) ? (message.data as Room['data']) : {},
      members: new Map(),
      nextMember: 1,
      start: undefined,
      matches: 0,
      loading: new Set(),
      loadTimer: undefined,
      label: typeof message.label === 'string' ? message.label.trim().slice(0, MAX_LABEL) : '',
      password: undefined,
      passes: new Map(),
    };
    if (typeof message.password === 'string' && message.password) {
      if (message.password.length > MAX_PASSWORD)
        return this.error(
          peer,
          'bad-request',
          `A room password has at most ${MAX_PASSWORD} characters.`,
          re,
        );
      const salt = randomBytes(16);
      room.password = { salt, hash: hashPassword(message.password, salt) };
    }
    this.rooms.set(room.code, room);
    this.enter(peer, room, false, clampInt(message.players, 1, maxPlayers, 1), message.tag);
    this.options.log(`room ${room.code} created by "${peer.name}" (${peer.game})`);
    this.broadcastRoom(room, peer, re);
  }

  private join(peer: Peer, message: Extract<ClientMessage, { t: 'join' }>, re?: number): void {
    if (peer.room)
      return this.error(peer, 'in-room', 'Leave your room before joining another one.', re);
    // A named room keeps its exact spelling; a code the relay gave is read in any case.
    const typed = typeof message.code === 'string' ? message.code.trim() : '';
    const code = this.rooms.has(typed) ? typed : typed.toUpperCase();
    const room = this.rooms.get(code);
    if (!room || room.game !== peer.game)
      return this.error(
        peer,
        'room-not-found',
        `No room "${code}". Check the code with the host.`,
        re,
      );
    if (room.password && !this.passOk(room, message.pass)) {
      if (typeof message.password !== 'string' || !message.password)
        return this.error(peer, 'password-needed', `Room ${code} needs its password.`, re);
      const typedHash = hashPassword(message.password.slice(0, MAX_PASSWORD), room.password.salt);
      if (!timingSafeEqual(typedHash, room.password.hash))
        return this.error(peer, 'wrong-password', `Wrong password for room ${code}.`, re);
    }
    const lateSpectator = room.start !== undefined && message.spectateIfStarted === true;
    const spectator = message.spectator === true || lateSpectator;
    const members = [...room.members.values()];
    if (spectator) {
      if (members.filter((m) => m.spectator).length >= room.maxSpectators)
        return this.error(peer, 'room-full', `Room ${code} has no spectator place left.`, re);
    } else {
      if (room.start)
        return this.error(
          peer,
          'started',
          `Room ${code} already started; join as a spectator.`,
          re,
        );
      const players = clampInt(message.players, 1, MAX_PLAYERS, 1);
      const taken = members.reduce((n, m) => n + m.players, 0);
      if (taken + players > room.maxPlayers)
        return this.error(
          peer,
          'room-full',
          `Room ${code} is full (${taken}/${room.maxPlayers} players).`,
          re,
        );
    }
    if (room.nextMember > 255) return this.error(peer, 'room-full', `Room ${code} is full.`, re);
    const players = spectator ? 0 : clampInt(message.players, 1, MAX_PLAYERS, 1);
    this.enter(peer, room, spectator, players, message.tag);
    if (lateSpectator) peer.waiting = clampInt(message.players, 1, MAX_PLAYERS, 1);
    this.broadcastRoom(room, peer, re);
    if (room.start) this.send(peer, { t: 'start', start: { ...room.start, late: true } });
  }

  private enter(peer: Peer, room: Room, spectator: boolean, players: number, tag: unknown): void {
    peer.tag = typeof tag === 'string' && tag ? tag.slice(0, MAX_TAG) : undefined;
    peer.room = room;
    peer.member = room.nextMember++;
    peer.spectator = spectator;
    peer.players = players;
    peer.ready = false;
    peer.readyPlayers = new Array<boolean>(players).fill(false);
    peer.waiting = 0;
    peer.lastPlayers = Math.max(1, players);
    room.members.set(peer.member, peer);
  }

  private passOk(room: Room, pass: unknown): boolean {
    if (typeof pass !== 'string') return false;
    const expires = room.passes.get(pass);
    return expires !== undefined && expires > Date.now();
  }

  /** A pass to the room for someone a member invites: it skips the password for a while. */
  private pass(peer: Peer, re?: number): void {
    const room = peer.room;
    if (!room) return this.error(peer, 'not-in-room', 'You are not in a room.', re);
    const now = Date.now();
    for (const [pass, expires] of room.passes) if (expires <= now) room.passes.delete(pass);
    if (room.passes.size >= MAX_PASSES) room.passes.delete(room.passes.keys().next().value!);
    const pass = randomBytes(12).toString('base64url');
    const expires = now + PASS_MS;
    room.passes.set(pass, expires);
    this.send(peer, { t: 'pass', re: re ?? 0, pass, expires });
  }

  private seatsTaken(room: Room, except?: Peer): number {
    let taken = 0;
    for (const member of room.members.values()) if (member !== except) taken += member.players;
    return taken;
  }

  private setReady(peer: Peer, ready: boolean, player: unknown): void {
    if (typeof player === 'number' && Number.isInteger(player)) {
      if (player < 0 || player >= peer.readyPlayers.length) return;
      peer.readyPlayers[player] = ready;
    } else peer.readyPlayers.fill(ready);
    peer.ready = peer.readyPlayers.length > 0 ? peer.readyPlayers.every(Boolean) : ready;
  }

  /** A member brings more or fewer local players (lobby only). */
  private setPlayers(
    peer: Peer,
    message: Extract<ClientMessage, { t: 'players' }>,
    re?: number,
  ): void {
    const room = peer.room;
    if (!room) return this.error(peer, 'not-in-room', 'You are not in a room.', re);
    if (room.start) return this.error(peer, 'started', 'Players change between matches only.', re);
    if (peer.spectator)
      return this.error(peer, 'bad-request', 'A spectator brings no players; send "spectate".', re);
    const players = clampInt(message.players, 1, MAX_PLAYERS, peer.players);
    if (this.seatsTaken(room, peer) + players > room.maxPlayers)
      return this.error(peer, 'room-full', `Room ${room.code} has no place for them.`, re);
    peer.players = players;
    peer.lastPlayers = players;
    peer.readyPlayers = Array.from({ length: players }, (_, i) => peer.readyPlayers[i] ?? false);
    peer.ready = peer.readyPlayers.every(Boolean);
    this.broadcastRoom(room, peer, re);
  }

  /** Host only: removes a member, or one local player of a member with several. */
  private kick(peer: Peer, message: Extract<ClientMessage, { t: 'kick' }>, re?: number): void {
    const room = peer.room;
    if (!room) return this.error(peer, 'not-in-room', 'You are not in a room.', re);
    if (room.host !== peer)
      return this.error(peer, 'not-host', 'Only the host removes players.', re);
    const target = room.members.get(message.member);
    if (!target || target === peer)
      return this.error(peer, 'bad-request', `No other member ${String(message.member)} here.`, re);
    const player = message.player;
    if (typeof player === 'number' && target.players > 1) {
      if (!Number.isInteger(player) || player < 0 || player >= target.players)
        return this.error(
          peer,
          'bad-request',
          `Member ${target.member} has no player ${player}.`,
          re,
        );
      if (room.start)
        return this.error(peer, 'started', 'Remove one player of a machine between matches.', re);
      target.players--;
      target.lastPlayers = target.players;
      target.readyPlayers.splice(player, 1);
      target.ready = target.readyPlayers.every(Boolean);
      this.send(target, { t: 'kicked-player', player });
      this.options.log(`room ${room.code}: player ${player} of "${target.name}" removed`);
      return this.broadcastRoom(room, peer, re);
    }
    this.options.log(`room ${room.code}: "${target.name}" removed by the host`);
    this.leaveRoom(target, false);
    this.send(target, { t: 'left-room', reason: 'kicked' });
    if (re !== undefined) {
      // The asker's answer: the room as it is now (leaveRoom already told everyone).
      this.send(peer, { t: 'room', re, room: this.state(room), you: peer.member });
    }
  }

  /** Host only: another player becomes the host. */
  private transferHost(
    peer: Peer,
    message: Extract<ClientMessage, { t: 'host' }>,
    re?: number,
  ): void {
    const room = peer.room;
    if (!room) return this.error(peer, 'not-in-room', 'You are not in a room.', re);
    if (room.host !== peer)
      return this.error(peer, 'not-host', 'Only the host gives the host role.', re);
    const target = room.members.get(message.member);
    if (!target || target.spectator)
      return this.error(
        peer,
        'bad-request',
        `Member ${String(message.member)} is not a player here.`,
        re,
      );
    room.host = target;
    this.options.log(`room ${room.code}: "${target.name}" is the host`);
    this.broadcastRoom(room, peer, re);
  }

  /** Between watching and playing; back to playing during a match waits for the next one. */
  private spectate(
    peer: Peer,
    message: Extract<ClientMessage, { t: 'spectate' }>,
    re?: number,
  ): void {
    const room = peer.room;
    if (!room) return this.error(peer, 'not-in-room', 'You are not in a room.', re);
    if (message.spectator === true) {
      if (peer.spectator) return this.broadcastRoom(room, peer, re);
      if (room.host === peer)
        return this.error(peer, 'bad-request', 'The host plays; give the host role first.', re);
      if (room.start)
        return this.error(peer, 'started', 'Watch from the next match: the players are set.', re);
      const spectators = [...room.members.values()].filter((m) => m.spectator).length;
      if (spectators >= room.maxSpectators)
        return this.error(peer, 'room-full', `Room ${room.code} has no spectator place left.`, re);
      peer.lastPlayers = Math.max(1, peer.players);
      peer.spectator = true;
      peer.players = 0;
      peer.readyPlayers = [];
      peer.ready = false;
      peer.waiting = 0;
      return this.broadcastRoom(room, peer, re);
    }
    if (!peer.spectator) return this.broadcastRoom(room, peer, re);
    const players = clampInt(message.players, 1, MAX_PLAYERS, peer.lastPlayers);
    if (room.start) {
      peer.waiting = players;
      return this.broadcastRoom(room, peer, re);
    }
    if (this.seatsTaken(room) + players > room.maxPlayers)
      return this.error(peer, 'room-full', `Room ${room.code} has no place for them.`, re);
    this.makePlayer(peer, players);
    this.broadcastRoom(room, peer, re);
  }

  private makePlayer(peer: Peer, players: number): void {
    peer.spectator = false;
    peer.players = players;
    peer.lastPlayers = players;
    peer.readyPlayers = new Array<boolean>(players).fill(false);
    peer.ready = false;
    peer.waiting = 0;
  }

  private list(game: string, started: boolean): RoomSummary[] {
    return [...this.rooms.values()]
      .filter((r) => r.public && (started || !r.start) && r.game === game)
      .map((r) => this.summary(r));
  }

  private summary(room: Room): RoomSummary {
    const members = [...room.members.values()];
    return {
      code: room.code,
      ...(room.label && { label: room.label }),
      host: room.host.name,
      players: members.reduce((n, m) => n + m.players, 0),
      maxPlayers: room.maxPlayers,
      spectators: members.filter((m) => m.spectator).length,
      locked: room.password !== undefined,
      started: room.start !== undefined,
      data: room.data,
    };
  }

  private state(room: Room): RoomState {
    return {
      code: room.code,
      game: room.game,
      host: room.host.member,
      maxPlayers: room.maxPlayers,
      maxSpectators: room.maxSpectators,
      public: room.public,
      started: room.start !== undefined,
      ...(room.label && { label: room.label }),
      locked: room.password !== undefined,
      data: room.data,
      members: [...room.members.values()].map((m) => ({
        id: m.member,
        name: m.name,
        players: m.players,
        spectator: m.spectator,
        ready: m.ready,
        ...(m.tag && { tag: m.tag }),
        ...(m.players > 1 && { readyPlayers: [...m.readyPlayers] }),
        ...(m.waiting > 0 && { waiting: m.waiting }),
        ...(m.away && { away: true }),
      })),
    };
  }

  /** Sends the room to every member; `asker` gets it as the answer to request `re`. */
  private broadcastRoom(room: Room, asker?: Peer, re?: number): void {
    const state = this.state(room);
    for (const member of room.members.values()) {
      const message: ServerMessage =
        member === asker && re !== undefined
          ? { t: 'room', re, room: state, you: member.member }
          : { t: 'room', room: state, you: member.member };
      this.send(member, message);
    }
  }

  /** Host only: replaces the room's free data. */
  private setData(peer: Peer, message: Extract<ClientMessage, { t: 'data' }>, re?: number): void {
    const room = peer.room;
    if (!room) return this.error(peer, 'not-in-room', 'You are not in a room.', re);
    if (room.host !== peer)
      return this.error(peer, 'not-host', 'Only the host changes the data.', re);
    if (!isRecord(message.data))
      return this.error(peer, 'bad-request', 'Room data must be an object.', re);
    room.data = message.data as Room['data'];
    this.broadcastRoom(room, peer, re);
  }

  /** Host only: the match is over, the room goes back to its lobby and can start again. */
  private end(peer: Peer, message: Extract<ClientMessage, { t: 'end' }>, re?: number): void {
    const room = peer.room;
    if (!room) return this.error(peer, 'not-in-room', 'You are not in a room.', re);
    if (room.host !== peer)
      return this.error(peer, 'not-host', 'Only the host ends the match.', re);
    room.start = undefined;
    if (isRecord(message.data)) room.data = message.data as Room['data'];
    for (const member of room.members.values()) {
      member.ready = false;
      member.readyPlayers.fill(false);
    }
    // Spectators waiting to play take the free places, first come first.
    for (const member of room.members.values()) {
      if (member.waiting > 0 && this.seatsTaken(room) + member.waiting <= room.maxPlayers)
        this.makePlayer(member, member.waiting);
    }
    this.options.log(`room ${room.code} back to its lobby`);
    this.broadcastRoom(room, peer, re);
  }

  private start(peer: Peer, message: Extract<ClientMessage, { t: 'start' }>, re?: number): void {
    const room = peer.room;
    if (!room) return this.error(peer, 'not-in-room', 'You are not in a room.', re);
    if (room.host !== peer)
      return this.error(peer, 'not-host', 'Only the host starts the match.', re);
    if (room.start) return this.error(peer, 'started', 'The match already started.', re);
    const waiting = [...room.members.values()].filter(
      (m) => m !== peer && !m.spectator && !m.ready,
    );
    if (waiting.length > 0) {
      return this.error(
        peer,
        'not-ready',
        `Waiting for ${waiting.map((m) => m.name).join(', ')} to be ready.`,
        re,
      );
    }
    const playing = [...room.members.values()].filter((m) => !m.spectator).length;
    const needed = this.options.minMembersToStart;
    if (playing < needed) {
      return this.error(peer, 'too-few-members', `A match needs ${needed} players' machines.`, re);
    }
    const players: MatchPlayerInfo[] = [];
    for (const member of room.members.values()) {
      if (member.spectator) continue;
      for (let i = 0; i < member.players; i++) {
        players.push({
          number: players.length + 1,
          member: member.member,
          name: member.players > 1 ? `${member.name} ${i + 1}` : member.name,
        });
      }
    }
    room.matches += 1;
    room.start = {
      match: room.matches,
      seed:
        typeof message.seed === 'string' && message.seed
          ? message.seed.slice(0, 64)
          : randomBytes(8).toString('hex'),
      players,
      spectators: [...room.members.values()].filter((m) => m.spectator).map((m) => m.member),
    };
    this.options.log(`room ${room.code} started with ${players.length} players`);
    for (const member of room.members.values()) {
      const start = { ...room.start, late: false };
      this.send(
        member,
        member === peer && re !== undefined ? { t: 'start', re, start } : { t: 'start', start },
      );
    }
    this.broadcastRoom(room);
    this.watchLoading(room);
  }

  /** Removes the machines that never join the match that just started (`loadMs`). */
  private watchLoading(room: Room): void {
    clearTimeout(room.loadTimer);
    room.loading.clear();
    if (this.options.loadMs <= 0) return;
    for (const member of room.members.values())
      if (!member.spectator) room.loading.add(member.member);
    const match = room.matches;
    room.loadTimer = setTimeout(() => {
      if (!room.start || room.matches !== match) return;
      const late = [...room.loading];
      room.loading.clear();
      for (const id of late) {
        const member = room.members.get(id);
        if (!member) continue;
        this.options.log(`room ${room.code}: "${member.name}" did not load the match in time`);
        this.leaveRoom(member, false);
        this.send(member, { t: 'left-room', reason: 'not-loaded' });
      }
    }, this.options.loadMs);
    (room.loadTimer as { unref?: () => void }).unref?.();
  }

  private binary(peer: Peer, data: Uint8Array): void {
    const room = peer.room;
    if (!room || data.length < 1) return;
    room.loading.delete(peer.member);
    const target = data[0]!;
    const frame = new Uint8Array(data.length);
    frame.set(data);
    frame[0] = peer.member;
    if (target === 0) {
      for (const member of room.members.values())
        if (member !== peer && !member.away) member.connection.send(frame);
    } else {
      const member = room.members.get(target);
      if (member && !member.away) member.connection.send(frame);
    }
  }

  private leaveRoom(peer: Peer, notify: boolean): void {
    const room = peer.room;
    if (!room) return;
    room.members.delete(peer.member);
    peer.room = undefined;
    if (notify) this.send(peer, { t: 'left-room' });
    if (room.members.size === 0) {
      clearTimeout(room.loadTimer);
      this.rooms.delete(room.code);
      this.options.log(`room ${room.code} closed`);
      return;
    }
    if (room.host === peer) {
      const members = [...room.members.values()];
      room.host = members.find((m) => !m.spectator) ?? members[0]!;
    }
    if (room.start)
      for (const member of room.members.values())
        this.send(member, { t: 'left', member: peer.member });
    this.broadcastRoom(room);
  }
}

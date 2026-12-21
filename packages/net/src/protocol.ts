// Relay protocol, shared by the client (`RelayClient`) and the server (`@blacklight/relay`).
// Control messages are JSON text frames; game data are binary frames:
//   client → server: [target member, 0 = everyone else][payload]
//   server → client: [sender member][payload]
// This module has no dependency so the server can bundle it.

export * from './matchmaking-protocol';
export { updateRatings } from './ratings';

/** Protocol version; the server refuses clients with another major version. */
export const PROTOCOL_VERSION = 1;

/** Default port of the relay server (also used for LAN hosting). */
export const DEFAULT_RELAY_PORT = 5360;

/** Room code letters: no 0/O, 1/I/L, so codes read aloud and typed on a pad without mistakes. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Length of a room code. */
export const ROOM_CODE_LENGTH = 5;

/** Most players in one room (SPEC: up to 8 players). */
export const MAX_PLAYERS = 8;

/** Largest message the relay forwards, in bytes. */
export const MAX_MESSAGE_BYTES = 64 * 1024;

/** JSON value carried in room data. */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** One connection in a room. */
export interface RoomMember {
  /** Id inside the room (1–255), used to address binary messages. */
  id: number;
  /** Display name sent in `hello`. */
  name: string;
  /** Local players on that machine (couch players joining together). 0 for spectators. */
  players: number;
  /** Watches the match without playing. */
  spectator: boolean;
  /** Ready flag shown in the lobby; the host can start once every player is ready. */
  ready: boolean;
  /** Short text the member's game gave on entering, such as a team. */
  tag?: string;
  /**
   * Ready flag of each local player, when the member has more than one: `ready` is true when all are.
   * Absent for a member with one player.
   */
  readyPlayers?: boolean[];
  /**
   * A spectator waiting to play: it joined a started room (`spectateIfStarted`) or asked to play again
   * (`spectate` with `false`) while the match ran. It becomes a player with this many local players when
   * the match ends, if the room has the places.
   */
  waiting?: number;
  /**
   * Its connection dropped: the relay keeps its place for a few seconds while it reconnects
   * ({@link RelayClient} does so by itself). Its players' inputs stop meanwhile.
   */
  away?: boolean;
}

/** A room as every member sees it. */
export interface RoomState {
  /** Room code to share with friends ({@link ROOM_CODE_LENGTH} letters of {@link ROOM_CODE_ALPHABET}). */
  code: string;
  /** Game id given in `hello`: only clients of the same game see and join the room. */
  game: string;
  /** Member id of the host: starts the match, gets the room when the host leaves. */
  host: number;
  /** Most players the room accepts, counting every member's local players. */
  maxPlayers: number;
  /** Most spectators the room accepts. */
  maxSpectators: number;
  /** Listed in the lobby (`list`); a private room is joined by code only. */
  public: boolean;
  /** The match has started: new members join as spectators. */
  started: boolean;
  /** Display name of the room, given at creation (not the code). */
  label?: string;
  /** A password protects the room: joining needs it, or a pass (`createPass`). */
  locked: boolean;
  /** Free data set by the host at creation (mode, map, settings). */
  data: { [key: string]: JsonValue };
  /** Members in join order, the host included. */
  members: RoomMember[];
}

/** A public room in the lobby list. */
export interface RoomSummary {
  /** Code to join it with. */
  code: string;
  /** Display name of the room, when it has one. */
  label?: string;
  /** Name of the host. */
  host: string;
  /** Players in the room now. */
  players: number;
  /** Most players the room accepts. */
  maxPlayers: number;
  /** Spectators in the room now. */
  spectators: number;
  /** A password protects the room. */
  locked: boolean;
  /** Its match runs: joining now means watching until the next one (`spectateIfStarted`). */
  started: boolean;
  /** The room's free data (mode, map), to show or filter in a lobby. */
  data: { [key: string]: JsonValue };
}

/** A player slot of a started match. */
export interface MatchPlayerInfo {
  /** Player number in the match, 1–8: `input.player(number)` in the simulation. */
  number: number;
  /** Member that controls it. */
  member: number;
  /** Name of the controlling member, to show on banners. */
  name: string;
}

/** What the server sends when the host starts the match. */
export interface StartInfo {
  /**
   * Number of this match in its room (1, 2, … for each start): a client hands each one out once, so a start
   * received twice (a repeated message, a reconnection) does not start the game twice.
   */
  match: number;
  /** Seed for the simulation's random generator, the same on every machine. */
  seed: string;
  /** Player slots, ordered by player number. */
  players: MatchPlayerInfo[];
  /** Member ids of the spectators. */
  spectators: number[];
  /** The member joined after the start (spectator): it must fetch the state from a player. */
  late: boolean;
}

/** Error codes of the relay. */
export type RelayErrorCode =
  | 'bad-request'
  | 'version'
  | 'no-name'
  | 'in-room'
  | 'not-in-room'
  | 'room-not-found'
  | 'room-taken'
  | 'room-full'
  | 'started'
  | 'not-host'
  | 'not-ready'
  | 'too-few-members'
  | 'server-full'
  | 'password-needed'
  | 'wrong-password';

/**
 * A control message from a client to the relay, sent as a JSON text frame. `id` is a request id
 * the server echoes as `re` in its answer. `RelayClient` writes these; a custom client or a test
 * server reads them.
 */
export type ClientMessage =
  | {
      /** First message: who connects, for which game and protocol. */
      t: 'hello';
      /** Display name of the member. */
      name: string;
      /** Game id: rooms are per game. */
      game: string;
      /** {@link PROTOCOL_VERSION} of the client. */
      version: number;
      /** The `token` of an earlier `welcome`: takes that connection's place back (its room, member id, match). */
      resume?: string;
    }
  | {
      /** Creates a room and joins it as host. */
      t: 'create';
      /** Request id, echoed as `re`. */
      id: number;
      /** A name players type to enter, used as the room's code. The relay makes a code without it. */
      name?: string;
      /** Most players, at most {@link MAX_PLAYERS}. */
      maxPlayers?: number;
      /** Most spectators. */
      maxSpectators?: number;
      /** Listed in the lobby. */
      public?: boolean;
      /** Local players of the host's machine. */
      players?: number;
      /** Short text shown to the others in {@link RoomMember.tag}, at most 32 characters. */
      tag?: string;
      /** Free room data (mode, map, settings). */
      data?: { [key: string]: JsonValue };
      /** Display name shown in lists, at most 32 characters; the code stays the way to join. */
      label?: string;
      /** Password needed to join, at most 64 characters; the relay keeps only its hash. */
      password?: string;
    }
  | {
      /** Joins a room by code. */
      t: 'join';
      /** Request id, echoed as `re`. */
      id: number;
      /** Room code. */
      code: string;
      /** Join as a spectator. */
      spectator?: boolean;
      /** Local players of this machine. */
      players?: number;
      /** Short text shown to the others in {@link RoomMember.tag}, at most 32 characters. */
      tag?: string;
      /** The room's password, when it is locked. */
      password?: string;
      /** A pass from a member of the room (`pass`): enters a locked room without its password. */
      pass?: string;
      /** A started room: enter as a spectator who plays from the next match instead of failing with `started`. */
      spectateIfStarted?: boolean;
    }
  | {
      /** Host only: replaces the room's free data, every member gets the new room state. */
      t: 'data';
      /** Request id, echoed as `re`. */
      id: number;
      /** The new data. */
      data: { [key: string]: JsonValue };
    }
  | {
      /** Host only: the match is over, the room goes back to its lobby. */
      t: 'end';
      /** Request id, echoed as `re`. */
      id: number;
      /** Replaces the room's free data: what the host tells the members comes next. */
      data?: { [key: string]: JsonValue };
    }
  | {
      /** Asks for the public rooms of the game. */
      t: 'list';
      /** Request id, echoed as `re`. */
      id: number;
      /** Lists started rooms too (they have `started: true`). */
      started?: boolean;
    }
  | {
      /** Leaves the current room. */
      t: 'leave';
    }
  | {
      /** Sets the member's ready flag, or one local player's. */
      t: 'ready';
      /** New value of the flag. */
      ready: boolean;
      /** Local player (0-based) whose flag this is; all of them when absent. */
      player?: number;
    }
  | {
      /** Changes how many local players the member brings (lobby only; a player leaving, a second joining). */
      t: 'players';
      /** Request id, echoed as `re`. */
      id: number;
      /** Local players, at least 1. */
      players: number;
    }
  | {
      /** Host only: removes a member from the room, or one of its local players. */
      t: 'kick';
      /** Request id, echoed as `re`. */
      id: number;
      /** Member id. */
      member: number;
      /** Local player (0-based) to remove, for a member with several; the whole member when absent. */
      player?: number;
    }
  | {
      /** Host only: gives the host role to another member. */
      t: 'host';
      /** Request id, echoed as `re`. */
      id: number;
      /** Member id of the new host (a player, not a spectator). */
      member: number;
    }
  | {
      /**
       * Switches between playing and watching. Back to playing during a match, the member waits
       * (`waiting`) and plays from the next one.
       */
      t: 'spectate';
      /** Request id, echoed as `re`. */
      id: number;
      /** `true` to watch, `false` to play. */
      spectator: boolean;
      /** Local players when going back to playing. @defaultValue the count before watching, or 1 */
      players?: number;
    }
  | {
      /** Asks for a pass to the room: it lets someone in without the password (an invitation). */
      t: 'pass';
      /** Request id, echoed as `re`. */
      id: number;
    }
  | {
      /** Starts the match (host only). */
      t: 'start';
      /** Request id, echoed as `re`. */
      id: number;
      /** Fixed seed; the server picks one when absent. */
      seed?: string;
    }
  | {
      /** Measures the round trip. */
      t: 'ping';
      /** Request id, echoed as `re`. */
      id: number;
    };

/**
 * Why the relay took a machine out of its room: `kicked`, the host removed it; `not-loaded`, it did not join the
 * running match in time (`loadMs`).
 */
export type LeaveReason = 'kicked' | 'not-loaded';

/**
 * A control message from the relay to a client, sent as a JSON text frame. `re` is the `id` of the
 * request it answers; messages without `re` are pushed by the server (room changes, a member left).
 */
export type ServerMessage =
  | {
      /** Answer to `hello`. */
      t: 'welcome';
      /** Server name and version, for logs. */
      server: string;
      /** {@link PROTOCOL_VERSION} of the server. */
      version: number;
      /** Secret of this connection, to take its place back after a drop (`hello` with `resume`). */
      token?: string;
      /** The connection took back the place of the dropped one: `room` (and `start` if a match runs) follow. */
      resumed?: boolean;
    }
  | {
      /** The room changed (created, joined, a member joined or set ready). */
      t: 'room';
      /** Request id this answers, when it answers one. */
      re?: number;
      /** The room as it is now. */
      room: RoomState;
      /** Member id of the receiver in the room. */
      you: number;
    }
  | {
      /** Answer to `list`. */
      t: 'rooms';
      /** Request id this answers. */
      re: number;
      /** Public rooms of the game. */
      rooms: RoomSummary[];
    }
  | {
      /** The receiver is out of its room (left, or the room closed). */
      t: 'left-room';
      /** Why, when the relay took it out (absent when it left by itself). */
      reason?: LeaveReason;
    }
  | {
      /** The host removed one of the receiver's local players; the others stay (their indexes shift down). */
      t: 'kicked-player';
      /** Local player (0-based) removed. */
      player: number;
    }
  | {
      /** Answer to `pass`. */
      t: 'pass';
      /** Request id this answers. */
      re: number;
      /** The pass, for `join`. */
      pass: string;
      /** When it stops working, in ms since the epoch. */
      expires: number;
    }
  | {
      /** The host started the match. */
      t: 'start';
      /** Request id this answers (for the host). */
      re?: number;
      /** Seed, player slots and spectators. */
      start: StartInfo;
    }
  | {
      /** A member left the room. */
      t: 'left';
      /** Member id of who left. */
      member: number;
    }
  | {
      /** A request failed. */
      t: 'error';
      /** Request id this answers, when it answers one. */
      re?: number;
      /** What went wrong, to branch on. */
      code: RelayErrorCode;
      /** Readable explanation, to log or show. */
      message: string;
    }
  | {
      /** Answer to `ping`. */
      t: 'pong';
      /** Request id this answers. */
      re: number;
    };

// Matchmaking protocol, shared by the client (`findMatch`) and the server
// (`@blacklight/matchmaker`): JSON text frames both ways. No dependency, the server bundles it.

/** Version of the matchmaking protocol; the server refuses another one. */
export const MATCHMAKING_VERSION = 1;

/** Default port of the matchmaker, next to the relay's 5360. */
export const DEFAULT_MATCHMAKER_PORT = 5361;

/** Longest player id, mode name or region name, in characters. */
export const MAX_ID_LENGTH = 64;

/** Seat of a match taken by nobody, for a bot of the game. */
export interface BotSeat {
  /** Team, from 0, in a mode with teams. */
  team?: number;
  /** Role left to it, in a mode with roles. */
  role?: string;
}

/** A match the server put together: where its players meet. */
export interface FoundMatch {
  /** Name of the relay room, a long random code only its players get. */
  room: string;
  /** Address of the relay of the chosen region. */
  relay: string;
  /** Region chosen for everybody. */
  region: string;
  /** Mode they queued for. */
  mode: string;
  /** Players of the match, over every machine, without the bots. */
  players: number;
  /** Seats the game fills with bots. */
  bots: BotSeat[];
  /** Which party of the match this one is, from 0. */
  party: number;
  /** Team of each player of each party, in a mode with teams. */
  teams?: number[][];
  /** Role of each player of each party, in a mode with roles. */
  roles?: string[][];
}

/** Values the game gives about a party for the server's own rule: up to 16, each a short text, a number or a boolean. */
export type PartyAttributes = { [name: string]: string | number | boolean };

/** Error codes of the matchmaker. */
export type MatchmakingErrorCode =
  | 'bad-request'
  | 'version'
  | 'unknown-game'
  | 'unknown-mode'
  | 'unknown-region'
  | 'latency'
  | 'party-size'
  | 'roles'
  | 'not-accepted'
  | 'penalty'
  | 'refused'
  | 'busy'
  | 'rate-limit';

/** A message from a client to the matchmaker. */
export type MatchmakingRequest =
  | {
      /** First message: which game, and who. */
      t: 'hello';
      /** {@link MATCHMAKING_VERSION} of the client. */
      version: number;
      /** Game id. */
      game: string;
      /** Player id: the only thing the server knows about a player. Never given to the others. */
      player: string;
      /** For a server that checks who connects (an access token). */
      token?: string;
      /** This connection only reports a result: it does not take the place of a search. */
      report?: boolean;
    }
  | {
      /** Enters the queue. */
      t: 'queue';
      /** Game mode, one of those the server is configured with. */
      mode: string;
      /** Players who come together and stay together. */
      party: number;
      /** Regions the player can reach, with the latency measured to each, in ms. */
      regions: { [name: string]: number };
      /** Skill of the party. The server may replace it. */
      rating?: number;
      /** Rated matches played, for placement. */
      played?: number;
      /** Roles each player of the party accepts. */
      roles?: string[][];
      /** Values for the server's own rule. */
      attributes?: PartyAttributes;
    }
  | {
      /** Leaves the queue, or declines the match. */
      t: 'cancel';
    }
  | {
      /** Accepts the match proposed. */
      t: 'accept';
    }
  | {
      /** The match began: nobody waits for this party any more. */
      t: 'started';
    }
  | {
      /** The match fell through: back in the queue. */
      t: 'requeue';
    }
  | {
      /** How a match ended, after a `hello` with `report`. */
      t: 'result';
      /** Room name of the match. */
      match: string;
      /** Place of each party, 1 for the winner. */
      places: number[];
    };

/** A message from the matchmaker to a client. */
export type MatchmakingMessage =
  | {
      /** Answer to `hello`. */
      t: 'welcome';
      /** {@link MATCHMAKING_VERSION} of the server. */
      version: number;
      /** Relay address of each region; empty for a relay on the matchmaker's host. */
      regions: { [name: string]: string };
    }
  | {
      /** In the queue; sent on entering and every few seconds. */
      t: 'queued';
      /** Seconds waited. */
      waited: number;
      /** Players waiting for this mode. */
      waiting: number;
      /** Accepted distance between ratings now, `null` when any is. */
      range: number | null;
      /** Seconds before the search ends without a match. */
      left: number;
    }
  | {
      /** A match is proposed: accept it or not. */
      t: 'proposal';
      /** Players of the match. */
      players: number;
      /** Seats filled with bots. */
      bots: number;
      /** Players who accepted. */
      accepted: number;
      /** Seconds to answer. */
      left: number;
    }
  | {
      /** A match is ready: meet in the relay room. */
      t: 'found';
      /** Where. */
      match: FoundMatch;
    }
  | {
      /** A player of the match left before it began. */
      t: 'player-left';
    }
  | {
      /** Out of the queue, as asked. */
      t: 'cancelled';
    }
  | {
      /** Nobody suitable came in time. */
      t: 'timeout';
    }
  | {
      /** The players agree on the result: the new rating of this party. */
      t: 'rated';
      /** New rating. */
      rating: number;
      /** Rated matches played, this one included. */
      played: number;
    }
  | {
      /** A request was refused. */
      t: 'error';
      /** What went wrong, to branch on. */
      code: MatchmakingErrorCode;
      /** Readable explanation. */
      message: string;
      /** Seconds to wait before trying again (`penalty`). */
      wait?: number;
    };

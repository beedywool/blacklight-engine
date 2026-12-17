import type { Unsubscribe } from '@blacklight/core';

/** What {@link MatchSearchView.status} says. */
export interface MatchSearchStatus {
  /** What the search is doing. */
  phase: 'connecting' | 'searching' | 'accepting' | 'joining' | 'done' | 'failed';
  /** Seconds since it began. */
  waited: number;
  /** Players waiting for the same mode. */
  waiting: number;
  /** Players of the match who have accepted it or arrived. */
  arrived: number;
  /** Players of the match, 0 while there is none. */
  players: number;
  /** Bots the match will have. */
  bots?: number;
  /** This player has accepted the match proposed (`accepting`). */
  accepted?: boolean;
  /** Seconds left to accept it. */
  left?: number | undefined;
  /** Why it failed. */
  error?:
    | {
        /** Short name of the reason, for your own texts. */
        code: string;
        /** What happened, in English. */
        message: string;
        /** Seconds before a new search is accepted. */
        wait?: number | undefined;
      }
    | undefined;
}

/**
 * A search for other players as `MatchmakingScreen` sees it. `findMatch()` of `@blacklight/net`
 * returns one; a game with its own service writes a small adapter.
 *
 * @example
 * ```ts
 * const search: MatchSearchView = findMatch('wss://match.example.com', options);
 * await this.ui.modal(MatchmakingScreen, { search });
 * ```
 */
export interface MatchSearchView {
  /** What it is doing now. */
  readonly status: MatchSearchStatus;
  /** Says when the status changes, at least once per second. */
  readonly events: {
    /** Calls `listener` at each change. */
    on(name: 'status', listener: (status: MatchSearchStatus) => void): Unsubscribe;
  };
  /** Gives up, or declines the match proposed. */
  cancel(): void;
  /** Accepts the match proposed, in a game that asks. */
  accept?(): void;
}

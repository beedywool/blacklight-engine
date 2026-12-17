import { updateRatings, type PartyAttributes } from '@blacklight/net/protocol';
import type { Mode } from './config';

/** A party of a {@link Candidate}. */
export interface CandidateParty {
  /** Players of the party. */
  readonly players: number;
  /** Its rating. */
  readonly rating: number;
  /** Seconds waited. */
  readonly waited: number;
  /** Latency to the region chosen, in ms. */
  readonly latency: number;
  /** Values the game gave to `findMatch`. Checked for their form, not for their truth. */
  readonly attributes: PartyAttributes;
  /** Team of each of its players, in a mode with teams. */
  readonly teams: readonly number[] | undefined;
}

/** A possible match, within the limits of the mode, given to a {@link MatchRule}. */
export interface Candidate {
  /** Mode name. */
  readonly mode: string;
  /** Region chosen. */
  readonly region: string;
  /** Who would play. */
  readonly parties: readonly CandidateParty[];
  /** Seats left to bots. */
  readonly bots: number;
  /** Highest rating minus lowest. */
  readonly skillGap: number;
  /** Distance between the average ratings of the teams furthest apart; 0 without teams. */
  readonly balance: number;
  /** Highest latency, in ms. */
  readonly latency: number;
  /** Score the server gives it from the weights of the mode, higher is better. */
  readonly score: number;
}

/**
 * May these parties play together, and how good is the match? `false` refuses it, `true` keeps the
 * score of the server, a number replaces the score. It sees matches already within the limits of the
 * mode; set `skill: false` or `latency: 'any'` to decide those yourself. Keep it fast and free of
 * random values: it runs for each possible match, and the simulator needs the same answer twice.
 *
 * @example
 * ```ts
 * // Same language, and the beginners among themselves.
 * const rule: MatchRule = ({ parties, score }) => {
 *   const [first] = parties;
 *   if (parties.some((p) => p.attributes.language !== first!.attributes.language)) return false;
 *   return parties.every((p) => p.rating < 800) ? score + 5 : score;
 * };
 * ```
 */
export type MatchRule = (candidate: Candidate) => boolean | number;

/** A result the parties agree on, given to a {@link RatingRule}. */
export interface RatedMatch {
  /** Mode name. */
  readonly mode: string;
  /** Rating of each party before the match. */
  readonly ratings: readonly number[];
  /** Place of each party, 1 for the winner; equal places are a draw. */
  readonly places: readonly number[];
  /** Rated matches each party had played. */
  readonly played: readonly number[];
  /** Team of each party, in a mode with teams that keep parties together. */
  readonly teams: readonly number[] | undefined;
}

/**
 * New rating of each party after a match, in the same order. `rating.floor` applies to what it returns.
 *
 * @example
 * ```ts
 * // Ten points for the winner, five less for the others.
 * const rate: RatingRule = ({ ratings, places }) =>
 *   ratings.map((rating, i) => rating + (places[i] === 1 ? 10 : -5));
 * ```
 */
export type RatingRule = (match: RatedMatch) => readonly number[];

/**
 * The rating update when a mode has no `rate`: Elo. In a mode with teams, the average ratings of the
 * teams are compared and everybody in a team moves for the team's result.
 */
export function defaultRate(match: RatedMatch, rating: Mode['rating']): number[] {
  const { ratings, places, played, teams } = match;
  const change = played.map((n) =>
    n < rating.placement.matches ? rating.placement.change : rating.change,
  );
  if (!teams) return updateRatings(ratings, places, change);
  const names = [...new Set(teams)];
  const of = (values: readonly number[], team: number) =>
    values.filter((_, i) => teams[i] === team);
  const averages = names.map((team) => average(of(ratings, team)));
  const placed = names.map((team) => Math.min(...of(places, team)));
  return ratings.map((own, i) => {
    const after = updateRatings(averages, placed, change[i]!);
    const team = names.indexOf(teams[i]!);
    return Math.round(own + after[team]! - averages[team]!);
  });
}

export function average(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;
}

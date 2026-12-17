/**
 * New ratings after a match (Elo): what a player gains depends on who was beaten. It is the default
 * rating update of `@blacklight/matchmaker`. Compute ratings where players cannot cheat.
 *
 * @param ratings - Rating of each player.
 * @param places - Place of each player, 1 for the winner; equal places are a draw.
 * @param change - Most points won or lost in a match; one number, or one per player. @defaultValue `32`
 *
 * @example
 * ```ts
 * updateRatings([1000, 1000], [1, 2]); // [1016, 984]
 * updateRatings([1400, 1000, 1000], [1, 2, 2]); // the favourite gains little
 * ```
 */
export function updateRatings(
  ratings: readonly number[],
  places: readonly number[],
  change: number | readonly number[] = 32,
): number[] {
  if (ratings.length !== places.length)
    throw new Error(
      `updateRatings needs one place per rating, got ${places.length} for ${ratings.length}.`,
    );
  return ratings.map((own, i) => {
    let won = 0;
    ratings.forEach((other, j) => {
      if (i === j) return;
      const expected = 1 / (1 + 10 ** ((other - own) / 400));
      const score = places[i]! < places[j]! ? 1 : places[i] === places[j] ? 0.5 : 0;
      won += score - expected;
    });
    const most = typeof change === 'number' ? change : change[i]!;
    return Math.round(own + (most * won) / Math.max(1, ratings.length - 1));
  });
}

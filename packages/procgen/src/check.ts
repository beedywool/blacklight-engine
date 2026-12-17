import { Cells, type GeneratedLevel } from './recipe';

/**
 * Walks through a level as a player does, picking up keys and opening the doors they open, and
 * says what cannot be reached. `generateLevel` has done it already: call it after changing a level
 * by hand.
 *
 * @returns One sentence for each problem; empty when there is none.
 * @example
 * ```ts
 * import { checkLevel } from '@blacklight/procgen';
 *
 * level.cells[12] = 0; // a rock falls
 * if (checkLevel(level).length > 0) level.cells[12] = 1;
 * ```
 */
export function checkLevel(
  level: Pick<
    GeneratedLevel,
    'columns' | 'rows' | 'cells' | 'rooms' | 'doors' | 'keys' | 'start' | 'exit'
  >,
): string[] {
  const { columns, rows, cells, doors, keys } = level;
  const indexOf = (cell: { column: number; row: number }) => cell.row * columns + cell.column;
  const closed = new Map<number, number>();
  for (const door of doors)
    if (door.lock !== undefined)
      for (const cell of door.cells) closed.set(indexOf(cell), door.lock);
  const keyAt = new Map(keys.map((key) => [indexOf(key.cell), key.lock]));
  const held = new Set<number>();
  const seen = new Set<number>();
  const waiting = new Map<number, number[]>();
  const queue = [indexOf(level.start)];
  for (const cell of queue) {
    if (seen.has(cell) || cell < 0 || cell >= columns * rows || cells[cell] === Cells.blocked)
      continue;
    const lock = closed.get(cell);
    if (lock !== undefined && !held.has(lock)) {
      waiting.set(lock, [...(waiting.get(lock) ?? []), cell]);
      continue;
    }
    seen.add(cell);
    const key = keyAt.get(cell);
    if (key !== undefined) {
      held.add(key);
      queue.push(...(waiting.get(key) ?? []));
    }
    if (cell % columns > 0) queue.push(cell - 1);
    if (cell % columns < columns - 1) queue.push(cell + 1);
    queue.push(cell - columns, cell + columns);
  }
  const out: string[] = [];
  for (const { lock, cell } of keys)
    if (!seen.has(indexOf(cell))) out.push(`The key of lock ${lock} cannot be reached.`);
  for (const room of level.rooms)
    if (!seen.has(indexOf(room.center))) out.push(`Room ${room.id} cannot be reached.`);
  if (!seen.has(indexOf(level.exit))) out.push('The exit cannot be reached.');
  return out;
}

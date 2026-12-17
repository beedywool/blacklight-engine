import type { Facing } from '@blacklight/core';

/** Where the hero is, as saved. */
export interface Place {
  /** Scene of the map. */
  map: string;
  /** Column of its cell. */
  column: number;
  /** Row of its cell. */
  row: number;
  /** Way it looks. */
  facing?: Facing;
  /** Name of the place, for the list of saves: `title` in the properties of the map. */
  title?: string;
}

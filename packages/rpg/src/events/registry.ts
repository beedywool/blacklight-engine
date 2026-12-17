import type { Scene } from '@blacklight/core';
import type { RpgMap } from './map';

/** Maps in play by scene. Apart, so behaviors and the save can look one up without importing it. */
export const maps = new WeakMap<Scene<never>, RpgMap>();

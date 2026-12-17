// Not run: `pnpm typecheck` checks that names of attacks and places turn typos into type errors.
import type { GameObject } from '@blacklight/core';
import { defineAttacks, defineWaves, fighter } from '../src/index';

declare const object: GameObject;

defineAttacks({
  jab: { cancels: [{ into: ['hook'], frames: 2 }] },
  // @ts-expect-error unknown attack in `cancels`
  hook: { cancels: [{ into: 'jb', frames: 2 }] },
});
const hero = fighter({
  attacks: { jab: {}, hook: { cancels: [{ into: 'jab', frames: [1, 2] }] } },
});
hero.of(object).attack('hook');
// @ts-expect-error unknown attack
hero.of(object).attack('hok');
const shared = defineAttacks({ bite: {} });
fighter({ attacks: shared }).of(object).attack('bite');
// @ts-expect-error unknown attack
fighter({ attacks: shared }).of(object).attack('bit');

defineWaves({
  places: { gate: { x: 0, y: 0 } },
  // @ts-expect-error unknown place
  waves: [{ groups: [{ spawn: 'Imp', at: 'gte' }] }],
});

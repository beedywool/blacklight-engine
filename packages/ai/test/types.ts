// Not run: `pnpm typecheck` checks that names of states and attacks turn typos into type errors.
import type { GameObject } from '@blacklight/core';
import { brain, states } from '../src/index';

declare const object: GameObject;

const guard = brain({
  start: 'patrol',
  states: {
    patrol: states.patrol({ onSight: 'chase' }),
    chase: states.chase({ onLost: 'patrol' }),
    shout: { update: (me) => (me.time > 5 ? 'chase' : undefined), leave: (me) => me.stop() },
  },
});
guard.of(object).go('chase');
// @ts-expect-error unknown state
guard.of(object).go('chas');

// @ts-expect-error unknown first state
brain({ start: 'patrl', states: { patrol: states.patrol() } });
brain({
  start: 'patrol',
  states: {
    // @ts-expect-error unknown state in an option
    patrol: states.patrol({ onSight: 'chas' }),
    chase: states.idle(),
  },
});
// @ts-expect-error unknown state returned
brain({ start: 'a', states: { a: { update: () => 'c' }, b: states.idle() } });

const kit = { attacks: { bite: {}, claw: {} } };
brain({ start: 'a', states: { a: states.attack({ kit, use: ['bite', 'claw'], onDone: 'a' }) } });
// @ts-expect-error unknown attack
brain({ start: 'a', states: { a: states.attack({ kit, use: 'bit', onDone: 'a' }) } });

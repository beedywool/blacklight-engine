// Not run: `pnpm typecheck` checks that registered names turn typos into type errors. It has its own
// tsconfig, as registering names here would change them for the other specs.
import {
  defineEnemies,
  defineItems,
  defineRpg,
  defineSkills,
  defineStatuses,
} from '@blacklight/rpg';
import { createBattle } from '@blacklight/rpg/battle';

const statuses = defineStatuses({
  poison: { name: 'P' },
  haste: { name: 'H', cancels: ['poison'] },
});
// @ts-expect-error unknown status in `cancels`
defineStatuses({ haste: { name: 'H', cancels: ['poisn'] } });

const skills = defineSkills({
  venom: { name: 'V', target: 'enemy', effects: [{ type: 'status', status: 'poison' }] },
});
defineSkills({
  // @ts-expect-error unknown status
  venom: { name: 'V', target: 'enemy', effects: [{ type: 'status', status: 'poisn' }] },
});

const items = defineItems({ saber: { name: 'S', equip: { slot: 'hand', skills: ['venom'] } } });
const enemies = defineEnemies({
  moth: { name: 'M', stats: { maxHp: 1 }, skills: ['venom'], drops: [{ item: 'saber' }] },
});
// @ts-expect-error unknown skill
defineEnemies({ moth: { name: 'M', stats: { maxHp: 1 }, skills: ['venm'] } });

declare module '@blacklight/rpg' {
  interface RpgRegister {
    statuses: keyof typeof statuses;
    skills: keyof typeof skills;
    items: keyof typeof items;
    enemies: keyof typeof enemies;
  }
}

const rpg = defineRpg({ statuses, skills, items, enemies });
const battle = createBattle(rpg, { seed: 1, party: [], enemies: ['moth'], items: { saber: 1 } });
// @ts-expect-error unknown enemy
createBattle(rpg, { seed: 1, party: [], enemies: ['moh'] });
// @ts-expect-error unknown skill
battle.check({ type: 'skill', unit: 'a', skill: 'venm' });

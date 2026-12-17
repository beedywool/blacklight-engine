// Not run: `pnpm typecheck` checks the names of quests, of their steps and of shops. Items are those
// registered in names.ts.
import { defineQuests, defineScripts, defineShops } from '@blacklight/rpg';

export const quests = defineQuests({
  bell: {
    name: 'B',
    steps: { find: { text: 'F', when: { items: { saber: 1 } } }, return: { text: 'R' } },
    reward: { items: { saber: 1 } },
  },
  errand: { name: 'E', steps: { go: { text: 'G' } } },
});
defineQuests({
  bell: {
    name: 'B',
    // @ts-expect-error unknown item in a condition
    steps: { find: { text: 'F', when: { items: { sabr: 1 } } } },
    // @ts-expect-error unknown item in a reward
    reward: { items: { sabr: 1 } },
  },
});

export const shops = defineShops({ stall: { name: 'S', sells: ['saber'] } });
// @ts-expect-error unknown item for sale
defineShops({ stall: { name: 'S', sells: ['sabr'] } });

declare module '@blacklight/rpg' {
  interface RpgRegister {
    quests: typeof quests;
    shops: keyof typeof shops;
  }
}

defineScripts({
  orla: async ({ rpg, choose, give, advance, openShop, startQuest }) => {
    const answer: 'yes' | 'no' = await choose({ yes: 'Y', no: 'N' }, { cancel: 'no' });
    // @ts-expect-error `cancel` is not an answer
    await choose({ yes: 'Y', no: 'N' }, { cancel: 'maybe' });
    if (answer === 'yes') await startQuest('bell');
    // @ts-expect-error unknown quest
    await startQuest('bel');
    await advance('bell', 'return');
    // @ts-expect-error a step of another quest
    await advance('bell', 'go');
    // @ts-expect-error unknown step
    rpg.quests.isAt('bell', 'retrun');
    await give('saber');
    // @ts-expect-error unknown item
    await give('sabr');
    await openShop('stall');
    // @ts-expect-error unknown shop
    await openShop('stal');
  },
});

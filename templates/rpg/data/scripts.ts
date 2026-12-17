// What people say and what happens on the maps. An object of a map names its script; the texts are
// keys of locales/.
import { defineScripts } from '@blacklight/rpg';

// Everything the story remembers. The save holds it, and the maps read it with `if` and `unless`.
declare module '@blacklight/core' {
  interface StateValues {
    'osk-joined': boolean;
    'nim-joined': boolean;
    'pack-beaten': boolean;
    'wind-back': boolean;
  }
}

export const scripts = defineScripts({
  intro: async ({ say, wait }) => {
    await wait(400);
    await say('intro.1');
    await say('intro.2');
    await say('intro.3', { speaker: 'ilka' });
  },

  haskel: async ({ rpg, say, choose, startQuest, give, complete }) => {
    const status = rpg.quests.status('still-air');
    if (status === 'completed') return say('haskel.after');
    if (rpg.quests.isAt('still-air', 'return')) {
      await say('haskel.back');
      await say('haskel.told', { speaker: 'ilka' });
      await complete('still-air');
      await say('haskel.end');
      return say('outro', { speaker: null });
    }
    if (status === 'active') return say('haskel.waiting');
    await say('haskel.1');
    await say('haskel.2');
    const answer = await choose({ yes: 'haskel.yes', no: 'haskel.no' }, { cancel: 'no' });
    if (answer === 'no') return say('haskel.refused');
    await startQuest('still-air');
    await say('haskel.gift');
    await give('tonic', 2);
  },

  pim: ({ flag, say }) => say(flag('wind-back') ? 'pim.after' : 'pim.hello'),
  abel: ({ flag, say }) => say(flag('wind-back') ? 'abel.after' : 'abel.hello'),
  berrin: ({ flag, say }) => say(flag('wind-back') ? 'berrin.after' : 'berrin.hello'),

  osk: async ({ rpg, say, recruit, setFlag, advance }) => {
    if (!rpg.quests.isAt('still-air', 'quarry')) return say('osk.busy');
    await say('osk.1');
    await say('osk.2', { speaker: 'ilka' });
    await say('osk.3');
    await recruit('osk', { level: 2 });
    await advance('still-air', 'hollow');
    // Last: the flag takes him off the map, and opens the way behind him.
    setFlag('osk-joined');
  },

  pack: async ({ say, startBattle, setFlag, heal, goto }) => {
    await say('pack.before');
    const { outcome } = await startBattle(['dustling', 'pebbleback', 'dustling'], {
      canLose: true,
    });
    if (outcome === 'won') return setFlag('pack-beaten');
    await say(outcome === 'fled' ? 'pack.fled' : 'pack.lost');
    if (outcome !== 'fled') await heal({ quiet: true });
    await goto('hollow', 'entrance');
  },

  nim: async ({ say, recruit, setFlag }) => {
    await say('nim.1');
    await say('nim.2', { speaker: 'osk' });
    await say('nim.3');
    await recruit('nim', { level: 2 });
    setFlag('nim-joined');
  },

  throat: async ({ flag, say, choose, move, goto }) => {
    if (!flag('nim-joined')) {
      await say('throat.dark');
      return move('hero', 'down');
    }
    const answer = await choose({ go: 'throat.go', wait: 'throat.wait' }, { cancel: 'wait' });
    if (answer === 'wait') return move('hero', 'down');
    await goto('throat');
  },
});

/** What is said around the battle of scenes/throat, which no map object starts. */
export const throat = defineScripts({
  before: async ({ say }) => {
    await say('hush.1', { speaker: 'hush' });
    await say('hush.2', { speaker: 'ilka' });
  },
  won: async ({ say, playSound, setFlag, advance, fade, goto }) => {
    await say('hush.3', { speaker: 'hush' });
    await say('hush.4', { speaker: 'ilka' });
    playSound('wind');
    await fade('out', { duration: 900, color: '#eaf6f2' });
    setFlag('wind-back');
    await say('hush.5');
    await advance('still-air', 'return');
    await goto('cairnmouth', 'cave');
  },
  lost: async ({ say, heal, goto }) => {
    await say('hush.lost');
    await heal({ quiet: true });
    await goto('hollow', 'throat');
  },
});

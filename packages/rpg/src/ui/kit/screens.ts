import { markRaw, reactive } from 'vue';
import { Dialogue, type ScreenHandle } from '@blacklight/ui';
import type { Scene } from '@blacklight/core';
import type { Notice, RpgScreens, ScriptView } from '../../events/screens';
import type { Rpg } from '../../rpg';
import { nameOf } from '../battle/messages';
import { playBattle } from '../battle/play-battle';
import MapHud from './MapHud.vue';
import {
  itemName,
  memberName,
  money,
  questText,
  spoken,
  statName,
  statsIn,
  tell,
} from './messages';
import PartyMenu from './PartyMenu.vue';
import SaveScreen from './SaveScreen.vue';
import { ScriptDialogue } from './script-dialogue';
import ScriptLayer from './ScriptLayer.vue';
import ShopScreen from './ShopScreen.vue';

/** What a notice says. */
function wordsOf(rpg: Rpg, notice: Notice): string {
  switch (notice.type) {
    case 'item':
    case 'lost-item': {
      const { count } = notice;
      const got = notice.type === 'item';
      const key = count > 1 ? (got ? 'gotItems' : 'gaveItems') : got ? 'gotItem' : 'gaveItem';
      return tell(key, { item: itemName(rpg, notice.item), count });
    }
    case 'money':
      return tell(notice.amount < 0 ? 'paidMoney' : 'gotMoney', {
        amount: money(Math.abs(notice.amount)),
      });
    case 'bag-full':
      return tell('noRoom', { item: itemName(rpg, notice.item) });
    case 'empty':
      return tell('emptyChest');
    case 'locked':
      return tell('locked');
    case 'unlocked':
      return tell('unlocked', { item: itemName(rpg, notice.item) });
    case 'joined':
      return tell('joined', { name: memberName(rpg, notice.id) });
    case 'restored':
      return tell('restored');
    case 'level-up': {
      const { id, to, before, after, skills } = notice.levelUp;
      const gains = statsIn(after).flatMap((stat) => {
        const by = (after[stat] ?? 0) - (before[stat] ?? 0);
        return by > 0 ? [`${statName(stat)} +${by}`] : [];
      });
      return [
        tell('levelUp', { name: memberName(rpg, id), level: to }),
        gains.join(' · '),
        ...(skills.length > 0
          ? [tell('learned', { list: skills.map((s) => nameOf(rpg.data, 'skills', s)).join(', ') })]
          : []),
      ]
        .filter(Boolean)
        .join('\n');
    }
    case 'quest': {
      const { quest, status } = notice;
      const name = questText(rpg, quest, 'name');
      if (status === 'started') return tell('questStarted', { quest: name });
      if (status === 'completed') return tell('questCompleted', { quest: name });
      if (status === 'failed') return tell('questFailed', { quest: name });
      const step = rpg.quests.step(quest as never);
      return tell('questAdvanced', { quest: name, step: questText(rpg, quest, `steps.${step}`) });
    }
  }
}

/** The message window of one map. */
class MapView implements ScriptView {
  private readonly script = markRaw(new ScriptDialogue());
  private readonly talk: { story: Dialogue | undefined } = reactive({ story: undefined });
  private readonly hud = reactive({
    blocked: false,
    cover: { opacity: 0, duration: 0, color: '' },
  });
  private layer: ScreenHandle | undefined;
  private endStory: (() => void) | undefined;

  constructor(
    private readonly scene: Scene<never>,
    private readonly rpg: Rpg,
    menu: (() => void) | undefined,
  ) {
    markRaw(rpg);
    scene.ui.open(MapHud, { state: this.hud, menu }, { enter: 'none', leave: 'none' });
  }

  block(on: boolean): void {
    this.hud.blocked = on;
    if (!on) {
      this.script.clear();
      this.layer?.close();
      this.layer = undefined;
      return;
    }
    this.layer ??= this.scene.ui.open(
      ScriptLayer,
      { rpg: this.rpg, script: this.script, state: this.talk },
      { blockInput: true, closeOnBack: false, enter: 'none', leave: 'fade' },
    );
  }

  say({ text, values, speaker, portrait }: Parameters<ScriptView['say']>[0]): Promise<void> {
    const known = speaker ? this.rpg.config.speakers?.[speaker] : undefined;
    const shown = portrait ?? known?.portrait;
    return this.script.say({
      text: spoken(text, values),
      // A name of `speakers` is translated by the window, with its color.
      ...(speaker && { speaker: known ? speaker : spoken(speaker) }),
      ...(shown && { portrait: shown }),
    });
  }

  notice(notice: Notice): Promise<void> {
    return this.script.say({ text: wordsOf(this.rpg, notice) });
  }

  choose(choices: readonly string[], cancel: number | undefined): Promise<number> {
    return this.script.ask(
      choices.map((text) => spoken(text)),
      cancel,
    );
  }

  story(
    story: object | string,
    { path, vars, bind }: Parameters<ScriptView['story']>[1],
  ): Promise<void> {
    const dialogue = markRaw(new Dialogue(story, { game: this.scene.game }));
    for (const [name, fn] of Object.entries(bind))
      dialogue.bind(name, fn as (...args: unknown[]) => unknown);
    this.script.clear();
    return new Promise((resolve) => {
      this.endStory = () => {
        this.endStory = undefined;
        this.talk.story = undefined;
        resolve();
      };
      dialogue.events.on('end', () => this.endStory?.());
      this.talk.story = dialogue;
      dialogue.start(path, vars);
    });
  }

  fade(opacity: number, duration: number, color: string): void {
    this.hud.cover = { opacity, duration, color: color || this.hud.cover.color };
  }

  cancel(): void {
    this.endStory?.();
    this.script.clear();
  }
}

/**
 * The windows of the kit, for `screens` in the config of `setupRpg`: the message window, choices
 * and Ink stories of scripts, battles, shops, the party menu and the save screen. They use the
 * theme of `@blacklight/ui`, and read on a 360 px wide phone as on a TV. To change one, give your
 * own in its place.
 *
 * @example
 * ```ts
 * import { rpgScreens } from '@blacklight/rpg/ui';
 * import MyShop from './ui/MyShop.vue';
 *
 * const config: RpgConfig = {
 *   data,
 *   screens: {
 *     ...rpgScreens,
 *     shop: async (scene, rpg, shop) => void (await scene.ui.push(MyShop, { shop }).result),
 *   },
 * };
 * ```
 */
export const rpgScreens: RpgScreens = {
  open: (scene, rpg, menu) => new MapView(scene, rpg, menu),
  battle: (scene, battle, options) => playBattle(scene, battle, options),
  shop: async (scene, _rpg, shop) => void (await scene.ui.push(ShopScreen, { shop }).result),
  menu: async (scene, _rpg, page) => void (await scene.ui.push(PartyMenu, { page }).result),
  save: async (scene) => void (await scene.ui.push(SaveScreen, { mode: 'save' }).result),
};

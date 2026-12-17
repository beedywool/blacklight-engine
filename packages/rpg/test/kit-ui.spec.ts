// RPG-05, RPG-06, QST-03: the windows of the kit, played with a keyboard on a game without a renderer.
import { EventBus, GameState, Random, type Game, type Scene } from '@blacklight/core';
import type { SaveSlotInfo } from '@blacklight/ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installUi, place, settle } from '../../ui/test/helpers';
import {
  defineItems,
  defineQuests,
  defineRpg,
  setupRpg,
  type RpgConfig,
  type ScriptView,
} from '../src/index';
import { PartyMenu, SaveScreen, rpgScreens } from '../src/ui/index';
import { config } from './kit-data';

/**
 * Compiled from:
 *
 *     EXTERNAL give(item, count)
 *     EXTERNAL count(item)
 *     Orla: You have {count("tea")} tea.
 *     * [Take some]
 *       ~ give("tea", 2)
 *       Orla: Now {count("tea")}.
 *     - -> END
 */
const STORY = String.raw`{"inkVersion":21,"root":[["^Orla: You have ","ev","str","^tea","/str",{"x()":"count","exArgs":1},"out","/ev","^ tea.","\n","ev","str","^Take some","/str","/ev",{"*":"0.c-0","flg":20},{"c-0":["\n","ev","str","^tea","/str",2,{"x()":"give","exArgs":2},"pop","/ev","\n","^Orla: Now ","ev","str","^tea","/str",{"x()":"count","exArgs":1},"out","/ev","^.","\n",{"->":"0.g-0"},{"#f":5}],"g-0":["end",["done",{"#n":"g-1"}],null]}],"done",null],"listDefs":{}}`;

let opened: ReturnType<typeof installUi> | undefined;
afterEach(() => {
  opened?.runtime.destroy();
  opened?.game.mount.remove();
  opened = undefined;
});

function open(more: Partial<RpgConfig> = {}) {
  const ui = installUi();
  opened = ui;
  const { runtime } = ui;
  const game = ui.game as unknown as Game & { stepOnce(): void };
  const slots: SaveSlotInfo[] = [];
  const save = {
    data: {},
    events: new EventBus(),
    config: { slots: 3 },
    reset() {},
    screenSlots: () => ({
      list: () => Promise.resolve([...slots]),
      save: (id: string, meta: object) => {
        slots.splice(0, slots.length, ...slots.filter((s) => s.id !== id), {
          ...meta,
          id,
          savedAt: 0,
        });
        return Promise.resolve();
      },
      load: vi.fn(() => Promise.resolve()),
      delete: (id: string) => {
        slots.splice(0, slots.length, ...slots.filter((s) => s.id !== id));
        return Promise.resolve();
      },
    }),
  };
  Object.assign(game, { save, state: new GameState(save as never), random: new Random('ui') });
  const rpg = setupRpg(game, { ...config, screens: rpgScreens, ...more });
  const scene = { ui: runtime.global, game } as unknown as Scene<never>;
  const all = (selector: string) => [...game.mount.querySelectorAll<HTMLElement>(selector)];
  // happy-dom has no layout: one column, with the actions of a slot side by side.
  const arrange = () =>
    all('[data-bl-focus]').forEach((element, i) => {
      const aside = element.closest('.rpgk-slot__actions, .rpgk-chips');
      const column = aside ? [...aside.children].indexOf(element) : 0;
      place(element, column * 110, (i - column) * 50);
    });
  const tap = async (...codes: string[]) => {
    for (const code of codes) {
      arrange();
      game.input.keyDown(code);
      game.stepOnce();
      game.input.keyUp(code);
      game.stepOnce();
      await settle();
    }
  };
  return {
    game,
    rpg,
    scene,
    runtime,
    slots,
    all,
    tap,
    text: (selector: string) =>
      all(selector).map((e) => e.textContent!.replace(/\s+/g, ' ').trim()),
    focused: () =>
      game.mount
        .querySelector<HTMLElement>('[data-bl-focused]')
        ?.textContent?.replace(/\s+/g, ' ')
        .trim(),
  };
}

describe('message window', () => {
  const talk = async (more?: Partial<RpgConfig>) => {
    const ui = open(more);
    const view: ScriptView = rpgScreens.open(ui.scene, ui.rpg, undefined);
    view.block(true);
    await settle();
    return { ...ui, view };
  };

  it('shows a line, finishes it, then goes on; the game reads no input', async () => {
    const ui = await talk({ speakers: { orla: { name: 'Orla', color: 'red' } } });
    expect(ui.game.input.blocked).toBe(true);
    const done = vi.fn();
    void ui.view
      .say({ text: 'Good {when}', values: { when: 'evening' }, speaker: 'orla' })
      .then(done);
    await settle();
    expect(ui.text('.bl-dialogue__name')).toEqual(['Orla']);
    expect(ui.all('.bl-dialogue__text')[0]!.textContent).toContain('Good evening');
    await ui.tap('Enter');
    await ui.tap('Enter');
    expect(done).toHaveBeenCalledOnce();
    ui.view.block(false);
    expect(ui.game.input.blocked).toBe(false);
  });

  it('keeps the question under its answers, and answers with back when allowed', async () => {
    const ui = await talk();
    void ui.view.say({ text: 'Help me?' });
    await settle();
    await ui.tap('Enter', 'Enter');
    const answer = vi.fn();
    void ui.view.choose(['Yes', 'No', 'Maybe'], 1).then(answer);
    await settle();
    expect(ui.text('.bl-dialogue__box').join()).toContain('Help me?');
    expect(ui.focused()).toBe('Yes');
    await ui.tap('ArrowDown', 'ArrowDown');
    await ui.tap('Escape');
    expect(answer).toHaveBeenCalledWith(1);
    void ui.view.choose(['A', 'B'], undefined).then(answer);
    await settle();
    await ui.tap('Escape');
    expect(answer).toHaveBeenCalledTimes(1);
    await ui.tap('Enter');
    expect(answer).toHaveBeenLastCalledWith(0);
  });

  it('keeps the question when a slow frame runs many steps at once', async () => {
    const ui = await talk();
    void ui.view.say({ text: 'Help me?' }).then(() => ui.view.choose(['Yes', 'No'], undefined));
    await settle();
    await ui.tap('Enter');
    ui.game.input.keyDown('Enter');
    for (let i = 0; i < 12; i++) ui.game.stepOnce();
    ui.game.input.keyUp('Enter');
    await settle();
    expect(ui.text('.bl-dialogue__choice')).toEqual(['Yes', 'No']);
    expect(ui.text('.bl-dialogue__box').join()).toContain('Help me?');
  });

  it('puts notices in words', async () => {
    const ui = await talk();
    const said = async (notice: Parameters<ScriptView['notice']>[0]) => {
      void ui.view.notice(notice);
      await settle();
      const [text] = ui.all('.bl-dialogue__text');
      return text!.textContent;
    };
    expect(await said({ type: 'item', item: 'tea', count: 2 })).toContain('Got Tea ×2.');
    expect(await said({ type: 'money', amount: -1500 })).toContain('Paid 1,500 coins.');
    ui.rpg.quests.start('bell');
    expect(await said({ type: 'quest', quest: 'bell', status: 'advanced' })).toContain(
      'The bell: Find the bell.',
    );
    const [levelUp] = ui.rpg.party.gainExperience(60);
    expect(await said({ type: 'level-up', levelUp: levelUp! })).toMatch(
      /Noor reaches level 3\.\nMax HP \+12 · Attack \+3\nLearned: Spark/,
    );
  });

  it('plays an Ink story that reads and changes the game', async () => {
    const ui = await talk();
    const ended = vi.fn();
    const { bag } = ui.rpg;
    void ui.view
      .story(STORY, {
        bind: { give: bag.add.bind(bag) as never, count: bag.count.bind(bag) as never },
      })
      .then(ended);
    await settle();
    expect(ui.all('.bl-dialogue__text')[0]!.textContent).toContain('You have 0 tea.');
    await ui.tap('Enter', 'Enter');
    expect(ui.focused()).toBe('Take some');
    await ui.tap('Enter');
    expect(ui.all('.bl-dialogue__text')[0]!.textContent).toContain('Now 2.');
    await ui.tap('Enter', 'Enter');
    expect(ended).toHaveBeenCalledOnce();
    expect(bag.count('tea')).toBe(2);
  });
});

describe('party menu', () => {
  const menu = async (page: string, prepare: (ui: ReturnType<typeof open>) => void = () => {}) => {
    const ui = open();
    prepare(ui);
    void rpgScreens.menu(ui.scene, ui.rpg, page);
    await settle();
    return ui;
  };

  it('uses an item on a member, and says when it would do nothing', async () => {
    const ui = await menu('items', ({ rpg }) => rpg.bag.add('key'));
    expect(ui.text('.rpgk-row')).toEqual(['Potion×1', 'Key×1']);
    await ui.tap('Enter');
    expect(ui.focused()).toContain('Noor');
    await ui.tap('Enter');
    expect(ui.text('.rpgk-note')).toEqual(['It would have no effect.']);
    ui.rpg.party.update('noor', { hp: 1 });
    await ui.tap('Enter');
    expect(ui.rpg.party.member('noor').hp).toBe(21);
    expect(ui.text('.rpgk-row')).toEqual(['Key×1']);
    expect(ui.focused()).toBe('Key×1');
  });

  it('wears a saber from the list of its slot, comparing first', async () => {
    const ui = await menu('equipment', ({ rpg }) => rpg.bag.add('saber'));
    expect(ui.text('.rpgk-row')).toEqual(['Weapon—', 'Body—']);
    await ui.tap('Enter');
    expect(ui.focused()).toBe('Saber×1');
    expect(ui.text('.rpgk-up')).toEqual(['▲ 13']);
    await ui.tap('Enter');
    expect(ui.rpg.party.stats('noor').attack).toBe(13);
    expect(ui.focused()).toBe('WeaponSaber');
    await ui.tap('Enter', 'Enter');
    expect(ui.rpg.party.member('noor').equipment).toEqual({});
    // Back leaves the slot first, then the menu.
    await ui.tap('Enter', 'Escape');
    expect(ui.all('.rpgk-panel')).toHaveLength(1);
  });

  it('swaps members, and shows the journal with steps done', async () => {
    const ui = await menu('party', ({ rpg }) => {
      rpg.party.join('tam');
      rpg.quests.start('bell');
      rpg.quests.advance('bell', 'give');
    });
    await ui.tap('Enter', 'ArrowDown', 'Enter');
    expect(ui.rpg.party.members.map((m) => m.id)).toEqual(['tam', 'noor']);
    await ui.tap('KeyE');
    expect(ui.text('.rpgk-steps__done')).toEqual(['Find the bell.', 'Wait for rain.']);
    expect(ui.text('.rpgk-detail')[0]).toContain('Reward: 50 coins, 60 experience, Potion ×2');
  });

  it('leaves out pages the game has no use for', async () => {
    const ui = open({ quests: undefined, saveAnywhere: false });
    ui.scene.ui.push(PartyMenu);
    await settle();
    expect(ui.text('.bl-tabs__tab')).toEqual(['Items', 'Equipment', 'Party']);
  });
});

describe('shop', () => {
  it('buys several, refuses what is too dear, and sells back', async () => {
    const ui = open();
    void rpgScreens.shop(ui.scene, ui.rpg, 'stand');
    await settle();
    expect(ui.text('.rpgk-row')).toEqual(['Potion 10 coins', 'Saber Left: 135 coins']);
    await ui.tap('Enter', 'ArrowRight', 'ArrowRight', 'ArrowLeft');
    expect(ui.focused()).toBe('×2 Buy for 20 coins');
    await ui.tap('Enter');
    expect([ui.rpg.bag.count('potion'), ui.rpg.money]).toEqual([3, 80]);
    expect(ui.text('.rpgk-note')).toEqual(['Here you are.']);
    await ui.tap('ArrowDown');
    expect(ui.text('.rpgk-changes')).toEqual(['NoorAttack +5']);
    await ui.tap('Enter', 'Enter');
    expect(ui.text('.rpgk-row')[1]).toContain('Sold out');
    await ui.tap('Enter');
    expect(ui.text('.rpgk-note')).toEqual(['Sold out']);
    await ui.tap('KeyE');
    expect(ui.text('.rpgk-row')).toEqual(['Potion ×35 coins', 'Saber ×120 coins']);
    await ui.tap('Enter', 'ArrowUp', 'Enter');
    expect([ui.rpg.bag.count('potion'), ui.rpg.money]).toEqual([0, 60]);
  });
});

describe('save screen', () => {
  it('writes an empty slot at once, and asks before touching a filled one', async () => {
    const ui = open();
    ui.rpg.store.set('place', { map: 'fen', column: 1, row: 1, title: 'Low Fen' });
    void rpgScreens.save(ui.scene, ui.rpg);
    await settle();
    expect(ui.all('[data-slot]')).toHaveLength(3);
    await ui.tap('Enter');
    expect(ui.slots).toMatchObject([{ id: '1', label: 'Low Fen', summary: 'Noor · Level 1' }]);
    expect(ui.text('[data-slot="1"]')[0]).toContain('Slot 1 · Low Fen');
    await ui.tap('Enter');
    expect(ui.focused()).toBe('Overwrite');
    await ui.tap('ArrowRight', 'ArrowRight');
    expect(ui.focused()).toBe('Delete');
    await ui.tap('Enter');
    expect(ui.slots).toEqual([]);
  });

  it('lists only what can be loaded when loading', async () => {
    const ui = open();
    ui.slots.push({ id: 'auto', savedAt: 0 });
    ui.scene.ui.push(SaveScreen, { mode: 'load' });
    await settle();
    expect(ui.text('[data-slot] b')).toEqual(['Automatic save']);
  });
});

it('translates names and texts from the locale files', async () => {
  const ui = open();
  ui.runtime.i18n.add('en', {
    rpg: { items: { potion: { name: 'Elixir' } }, kit: { count: 'x{count}' } },
  } as never);
  void rpgScreens.menu(ui.scene, ui.rpg);
  await settle();
  expect(ui.text('.rpgk-row')).toEqual(['Elixirx1']);
});

it('takes every name and text from the locale files when the definitions have none', async () => {
  const bare = defineRpg({ items: defineItems({ rope: { price: 5 } }) });
  const ui = open({
    data: bare,
    shops: {},
    scripts: {},
    quests: defineQuests({ climb: { steps: { go: {} } } }),
    speakers: { ana: { color: '#fff' } },
    start: { items: { rope: 1 } },
  });
  ui.rpg.quests.start('climb');
  ui.runtime.i18n.add('en', {
    rpg: {
      items: { rope: { name: 'Rope', description: 'Ten steps long.' } },
      quests: { climb: { name: 'The climb', steps: { go: 'Go up.' } } },
    },
  } as never);
  void rpgScreens.menu(ui.scene, ui.rpg);
  await settle();
  expect(ui.text('.rpgk-row')).toEqual(['Rope×1']);
  expect(ui.text('.rpgk-page')[0]).toContain('Ten steps long.');
  void rpgScreens.menu(ui.scene, ui.rpg, 'journal');
  await settle();
  expect(ui.text('[data-page="journal"]')[0]).toContain('Go up.');
});

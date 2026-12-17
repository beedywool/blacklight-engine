// BTL-06: the face-to-face screen on a game without a renderer.
import { afterEach, describe, expect, it } from 'vitest';
import type { Scene } from '@blacklight/core';
import { SimulatedNetwork } from '@blacklight/net/testing';
import { installUi, settle, wait } from '../../ui/test/helpers';
import {
  createBattle,
  type Battle,
  type BattleOptions,
  type BattleResult,
} from '../src/battle/index';
import { Duel } from '../src/online/index';
import { playBattle, type PlayBattleOptions } from '../src/ui/index';
import { fighter, rpg } from './battle-data';

let opened: ReturnType<typeof installUi> | undefined;
afterEach(() => {
  opened?.runtime.destroy();
  opened?.game.mount.remove();
  opened = undefined;
});

async function show(battle: Battle, options: PlayBattleOptions = {}, messages: object = {}) {
  const ui = installUi();
  opened = ui;
  const { game, runtime } = ui;
  runtime.i18n.add('en', messages as never);
  const scene = { ui: runtime.global } as unknown as Scene;
  let result: BattleResult | undefined;
  void playBattle(scene, battle, { speed: 0, ...options }).then((r) => (result = r));
  await settle();
  const all = (selector: string) => [...game.mount.querySelectorAll<HTMLElement>(selector)];
  const tap = async (code: string) => {
    game.input.keyDown(code);
    game.stepOnce();
    game.input.keyUp(code);
    game.stepOnce();
    await settle();
  };
  return {
    game,
    all,
    tap,
    result: () => result,
    text: (selector: string) => all(selector).map((e) => e.textContent!.trim()),
    entry: (label: string) => all('.rpg-menu__entry').find((e) => e.textContent!.includes(label))!,
    focused: () => game.mount.querySelector<HTMLElement>('[data-bl-focused]'),
  };
}

const duo = (options: Partial<BattleOptions> = {}) =>
  createBattle(rpg, {
    seed: 4,
    party: [fighter('ana', { speed: 20 }), fighter('bo', { speed: 15 })],
    enemies: ['moth', 'golem'],
    items: { potion: 2 },
    ...options,
  });

describe('face-to-face screen', () => {
  it('asks for a command, aims, and plays it', async () => {
    const battle = duo();
    const view = await show(battle);
    expect(view.text('.rpg-menu__entry')).toEqual(['ATTACK', 'SKILL', 'ITEM', 'GUARD', 'ESCAPE']);
    expect(view.focused()).toBe(view.entry('ATTACK'));
    expect(view.game.input.blocked).toBe(true);
    await view.tap('Enter');
    expect(view.focused()!.dataset.unit).toBe('moth');
    await view.tap('Enter');
    expect(battle.log.actions[0]).toEqual({ type: 'attack', unit: 'ana', target: 'moth' });
    expect(view.text('.rpg-menu__who')[0]).toContain('Bo');
    expect(view.all('.rpg-mark').length).toBeGreaterThan(0);
  });

  it('goes back one step at a time and never closes', async () => {
    const view = await show(duo());
    view.entry('SKILL').click();
    await settle();
    expect(view.entry('Ember').textContent).toContain('4 MP');
    view.entry('Ember').click();
    await settle();
    expect(view.all('.rpg-battle--aiming')).toHaveLength(1);
    await view.tap('Escape');
    expect(view.entry('Ember')).toBeDefined();
    await view.tap('Escape');
    expect(view.entry('ATTACK')).toBeDefined();
    await view.tap('Escape');
    expect(view.entry('ATTACK')).toBeDefined();
  });

  it('keeps what cannot be used grey', async () => {
    const battle = duo({ items: {}, party: [{ ...fighter('ana', { speed: 20 }), mp: 3 }] });
    const view = await show(battle);
    expect(view.entry('ITEM').getAttribute('aria-disabled')).toBe('true');
    view.entry('SKILL').click();
    await settle();
    expect(view.entry('Ember').getAttribute('aria-disabled')).toBe('true');
    view.entry('Ember').click();
    await settle();
    expect(battle.log.actions).toEqual([]);
  });

  it('shows a whole side when a skill touches everyone', async () => {
    const battle = duo();
    const view = await show(battle);
    view.entry('SKILL').click();
    await settle();
    view.entry('Gale').click();
    await settle();
    expect(view.all('.rpg-spot--aimed').map((e) => e.dataset.unit)).toEqual(['moth', 'golem']);
    await view.tap('Enter');
    expect(battle.log.actions[0]).toEqual({ type: 'skill', unit: 'ana', skill: 'gale' });
  });

  it('first person: the party is only cards, which can be aimed at', async () => {
    const battle = duo();
    const view = await show(battle, { view: 'first-person' });
    expect(view.all('.rpg-spot').map((e) => e.dataset.unit)).toEqual(['moth', 'golem']);
    view.entry('ITEM').click();
    await settle();
    view.entry('Potion').click();
    await settle();
    expect(view.focused()!.dataset.card).toBe('ana');
    view.all('[data-card="bo"]')[0]!.click();
    await settle();
    expect(battle.log.actions[0]).toMatchObject({ type: 'item', target: 'bo' });
  });

  it('ends on the rewards, then gives the result', async () => {
    const battle = duo({ enemies: ['moth'], party: [fighter('ana', { speed: 20, attack: 200 })] });
    const view = await show(battle);
    await view.tap('Enter');
    await view.tap('Enter');
    expect(view.text('.rpg-summary__title')).toEqual(['VICTORY']);
    await wait(700);
    expect(view.text('.rpg-summary__gains')[0]).toContain('+12');
    expect(view.text('.rpg-summary__item')).toEqual(['Potion ×1']);
    expect(view.result()).toBeUndefined();
    await view.tap('Enter');
    expect(view.result()).toMatchObject({ outcome: 'won', rewards: { experience: 12, money: 5 } });
  });

  it('names fighters from the locale files, and keeps the names a player gave', async () => {
    const battle = duo({
      party: [{ ...fighter('ana'), name: 'Zoe' }],
      enemies: ['moth', 'moth', { enemy: 'golem', name: 'Old Cairn' }],
    });
    const view = await show(
      battle,
      {},
      {
        rpg: { enemies: { moth: { name: 'Phalène' }, golem: { name: 'Golem' } } },
      },
    );
    expect(view.text('.rpg-spot__name')).toEqual(
      expect.arrayContaining(['Zoe', 'Phalène A', 'Phalène B', 'Old Cairn']),
    );
  });

  it('refuses a battle with a board', async () => {
    const board = { columns: 3, rows: 1, terrain: ['plain', 'plain', 'plain'] };
    const at = (column: number) => ({ cell: { column, row: 0 } });
    const battle = createBattle(rpg, {
      seed: 1,
      board,
      party: [fighter('ana', {}, at(0))],
      enemies: [{ enemy: 'moth', ...at(2) }],
    });
    await expect(playBattle({} as Scene, battle)).rejects.toThrow(/spawn a TacticsView/);
  });

  it('online: shows the time, plays when it runs out, and ends when the other leaves', async () => {
    const net = new SimulatedNetwork();
    const duels = net.matches({ players: 2 }).map(
      (match, i) =>
        new Duel(match, {
          data: rpg,
          team: { units: [fighter(i ? 'cy' : 'ana')] },
          battle: { order: 'rounds' },
          turnTime: 3000,
        }),
    );
    const run = (steps: number) => {
      for (let i = 0; i < steps; i++) {
        net.advance(16);
        for (const duel of duels) duel.poll(16);
      }
    };
    run(20);
    const battle = await duels[0]!.ready;
    const view = await show(battle, { controller: duels[0]! });
    view.game.stepOnce();
    await settle();
    expect(view.text('.rpg-clock')[0]).toMatch(/^[23] s$/);
    run(230);
    view.game.stepOnce();
    await settle();
    expect(battle.log.actions.length).toBeGreaterThan(2);
    net.disconnect(2);
    run(5);
    view.game.stepOnce();
    await settle();
    expect(view.text('.rpg-summary__title')).toEqual(['VICTORY']);
    expect(view.text('.rpg-summary__reason')).toEqual(['A player left.']);
  });
});

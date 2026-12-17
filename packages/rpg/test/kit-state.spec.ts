import { describe, expect, it, vi } from 'vitest';
import { defineQuests, defineShops, rpgOf, setupRpg, statsAtLevel } from '../src/index';
import { applyUse } from '../src/inventory/use';
import { bareGame, config, data } from './kit-data';

const start = (more = {}) => setupRpg(bareGame(), { ...config, ...more });

describe('setupRpg', () => {
  it('starts with what the config gives, and a new game gets it back', async () => {
    const rpg = start();
    expect(rpg.money).toBe(100);
    expect(rpg.bag.count('potion')).toBe(1);
    expect(rpg.party.members.map((m) => [m.id, m.hp, m.mp, m.skills])).toEqual([
      ['noor', 40, 10, ['glow']],
    ]);
    // Defaults: an untouched game adds nothing to the save.
    expect(rpg.game.save.data).toEqual({});
    rpg.money = 3;
    rpg.bag.add('tea');
    await rpg.newGame();
    expect([rpg.money, rpg.bag.count('tea')]).toEqual([100, 0]);
  });

  it('gives one RPG per game, and takes new definitions without losing the party', () => {
    const rpg = start();
    rpg.bag.add('tea', 2);
    const items = { ...data.items, tea: { ...data.items.tea!, name: 'Mint tea' } };
    expect(setupRpg(rpg.game, { ...config, data: { ...data, items } })).toBe(rpg);
    expect(rpgOf(rpg.game)).toBe(rpg);
    expect(rpg.bag.entries().find((e) => e.item === 'tea')).toMatchObject({
      count: 2,
      definition: { name: 'Mint tea' },
    });
    expect(() => rpgOf(bareGame())).toThrow(/setupRpg/);
  });

  it('says what is wrong in shops and quests at once', () => {
    expect(() => start({ shops: defineShops({ s: { name: 'S', sells: ['feather'] } }) })).toThrow(
      /has no price/,
    );
    expect(() => start({ shops: defineShops({ s: { name: 'S', sells: ['potoin'] } }) })).toThrow(
      /potoin.*potion/s,
    );
    expect(() =>
      start({
        quests: defineQuests({
          q: { name: 'Q', steps: { a: { text: '' } }, reward: { items: { gem: 1 } } },
        }),
      }),
    ).toThrow(/gem/);
    expect(() => defineQuests({ q: { name: 'Q', steps: {} } })).toThrow(/no step/);
  });
});

describe('bag', () => {
  it('stops at the size of a pile and takes all or nothing', () => {
    const { bag } = start();
    expect([bag.add('tea', 2), bag.add('tea', 2), bag.count('tea')]).toEqual([2, 1, 3]);
    expect([bag.take('tea', 4), bag.count('tea')]).toEqual([false, 3]);
    expect([bag.take('tea', 3), bag.count('tea'), bag.entries().length]).toEqual([true, 0, 1]);
    expect(() => bag.add('te')).toThrow(/Did you mean "tea"/);
  });

  it('uses items on one member or on all, and keeps them when nothing would change', () => {
    const rpg = start();
    const { bag, party } = rpg;
    expect(bag.use('potion', 'noor')).toEqual({ used: false, reason: 'no-effect' });
    party.update('noor', { hp: 5 });
    expect(bag.use('potion')).toEqual({ used: false, reason: 'target-needed' });
    expect(bag.use('potion', 'noor')).toEqual({
      used: true,
      outcomes: [{ id: 'noor', hp: 20, mp: 0, cured: [] }],
    });
    expect(bag.use('potion', 'noor')).toEqual({ used: false, reason: 'none' });
    party.join('tam');
    party.update('tam', { hp: 1, statuses: [{ status: 'poison' }] });
    bag.add('tea');
    bag.add('bomb');
    bag.add('feather');
    expect(bag.use('bomb')).toEqual({ used: false, reason: 'not-usable' });
    expect(bag.use('tea')).toMatchObject({
      used: true,
      outcomes: [{ id: 'noor' }, { id: 'tam', cured: ['poison'] }],
    });
    party.update('tam', { hp: 0 });
    expect(bag.targets('feather').map((m) => m.id)).toEqual(['tam']);
    expect(bag.use('feather', 'tam')).toMatchObject({ used: true });
    expect(party.member('tam').hp).toBe(20);
  });

  it('does not heal the fallen nor keep statuses that end with a battle', () => {
    const { party } = start();
    const noor = party.member('noor');
    const stats = party.stats('noor');
    const use = (effects: never[]) => ({ target: 'ally' as const, effects });
    expect(
      applyUse(data, use([{ type: 'heal', amount: 9 } as never]), { ...noor, hp: 0 }, stats),
    ).toBeUndefined();
    expect(
      applyUse(data, use([{ type: 'status', status: 'haste' } as never]), noor, stats),
    ).toBeUndefined();
  });
});

describe('party', () => {
  it('moves equipment between the bag and a member, within who can wear it', () => {
    const { bag, party } = start();
    bag.add('saber');
    bag.add('robe');
    expect(party.canEquip('noor', 'robe')).toBe(false);
    expect(party.equip('noor', 'robe')).toBe(false);
    expect(party.preview('noor', { item: 'saber' }).attack).toBe(13);
    expect(party.equip('noor', 'saber')).toBe(true);
    expect([party.stats('noor').attack, party.baseStats('noor').attack]).toEqual([13, 8]);
    expect(party.skills('noor')).toEqual(['glow', 'spark']);
    expect(bag.has('saber')).toBe(false);
    expect(party.unequip('noor', 'weapon')).toBe(true);
    expect(party.unequip('noor', 'weapon')).toBe(false);
    expect(bag.has('saber')).toBe(true);
    expect(party.slots).toEqual(['weapon', 'body']);
  });

  it('lowers points with the maximum when armor comes off, and gives gear back on leaving', () => {
    const { bag, party } = start();
    party.join('tam');
    expect(party.member('tam')).toMatchObject({ hp: 40, equipment: { body: 'robe' } });
    party.unequip('tam', 'body');
    expect(party.member('tam').hp).toBe(30);
    party.equip('tam', 'robe');
    party.leave('tam');
    expect([bag.count('robe'), party.find('tam')]).toEqual([1, undefined]);
    expect(() => party.member('tam')).toThrow(/Members: noor/);
  });

  it('gains levels: stats, points and skills', () => {
    const rpg = start();
    const heard = vi.fn();
    rpg.events.on('level-up', heard);
    rpg.party.update('noor', { hp: 10 });
    expect(rpg.party.gainExperience(19)).toEqual([]);
    expect(rpg.party.progress('noor')).toEqual({ level: 1, gained: 19, needed: 20 });
    const [up] = rpg.party.gainExperience(41);
    expect(up).toMatchObject({ id: 'noor', from: 1, to: 3, skills: ['spark'] });
    expect(heard).toHaveBeenCalledOnce();
    expect(rpg.party.member('noor')).toMatchObject({ level: 3, hp: 22, experience: 60 });
    expect(rpg.party.stats('noor')).toMatchObject({ maxHp: 52, attack: 11 });
    expect(statsAtLevel(data.actors.noor!, 2).attack).toBe(9);
  });

  it('gives nothing to the fallen and stops at the highest level', () => {
    const rpg = start({ levels: { max: 2 } });
    rpg.party.join('tam');
    rpg.party.update('tam', { hp: 0 });
    rpg.party.gainExperience(1000);
    expect(rpg.party.member('noor')).toMatchObject({ level: 2, experience: 20 });
    expect(rpg.party.progress('noor').needed).toBe(0);
    expect(rpg.party.member('tam').experience).toBe(0);
  });

  it('keeps an order, the first ones fighting', () => {
    const rpg = start({ partySize: 1 });
    rpg.party.join('tam', { level: 4, name: 'Tamsin' });
    rpg.party.move('tam', 0);
    expect(rpg.party.active.map((m) => m.id)).toEqual(['tam']);
    expect(rpg.party.nameOf('tam')).toBe('Tamsin');
  });
});

describe('applyBattle', () => {
  it('writes points, rewards and spent items back', () => {
    const rpg = start();
    const { levelUps } = rpg.applyBattle({
      outcome: 'won',
      rewards: { experience: 20, money: 7, items: [{ item: 'tea', count: 1 }] },
      party: [{ id: 'noor', hp: 12, mp: 3, statuses: [{ status: 'poison' }] }],
      itemsUsed: [{ item: 'potion', count: 1 }],
    } as never);
    expect(levelUps).toHaveLength(1);
    expect([rpg.money, rpg.bag.count('potion'), rpg.bag.count('tea')]).toEqual([107, 0, 1]);
    expect(rpg.party.member('noor')).toMatchObject({
      hp: 18,
      mp: 3,
      statuses: [{ status: 'poison' }],
    });
  });

  it('brings the active party and the items fit for battle', () => {
    const rpg = start();
    rpg.party.update('noor', { hp: 9 });
    rpg.bag.add('key');
    const battle = rpg.createBattle(['moth'], { seed: 1 });
    expect(battle.state.units.map((u) => [u.name, u.hp])).toEqual([
      ['Noor', 9],
      ['Moth', 5],
    ]);
    expect(battle.state.items.party).toEqual({ potion: 1 });
  });

  it('places the members on a board, and leaves out those without a cell', () => {
    const rpg = start();
    rpg.party.join('tam');
    const board = { columns: 3, rows: 1, terrain: ['floor', 'floor', 'floor'] };
    const enemies = [{ enemy: 'moth', cell: { column: 2, row: 0 } }];
    const battle = rpg.createBattle(enemies, { board, cells: [{ column: 0, row: 0 }] });
    expect(battle.state.units.map((u) => [u.id, u.cell!.column])).toEqual([
      ['noor', 0],
      ['moth', 2],
    ]);
  });
});

describe('shop', () => {
  it('sells within money, stock and room, and remembers what it sold', () => {
    const rpg = start();
    const stand = rpg.shop('stand');
    expect(stand.shelf().map((e) => [e.item, e.price, e.stock])).toEqual([
      ['potion', 10, Infinity],
      ['saber', 35, 1],
    ]);
    expect(stand.buy('saber')).toEqual({ done: true, total: 35 });
    expect(rpg.shop('stand').buy('saber')).toEqual({ done: false, reason: 'sold-out' });
    expect(stand.buy('potion', 7)).toEqual({ done: false, reason: 'money' });
    expect(stand.affordable('potion')).toBe(6);
    expect(stand.buy('tea')).toEqual({ done: false, reason: 'not-for-sale' });
    rpg.party.gainExperience(20);
    rpg.money = 1000;
    expect(stand.affordable('tea')).toBe(3);
    expect(stand.buy('tea', 4)).toEqual({ done: false, reason: 'bag-full' });
  });

  it('buys at its rate, never key items', () => {
    const rpg = start();
    const stand = rpg.shop('stand');
    rpg.bag.add('key');
    expect(stand.sell('key')).toEqual({ done: false, reason: 'not-for-sale' });
    expect(stand.sell('potion')).toEqual({ done: true, total: 5 });
    expect(stand.sell('potion')).toEqual({ done: false, reason: 'none' });
    expect(() => rpg.shop('stnd')).toThrow(/stand/);
  });
});

describe('quests', () => {
  it('moves on by conditions, skipping steps that already hold', () => {
    const rpg = start();
    const log: string[] = [];
    rpg.events.on('quest-started', (e) => log.push(`start ${e.quest}`));
    rpg.events.on('quest-advanced', (e) => log.push(`${e.quest} ${e.step}`));
    rpg.events.on('quest-completed', (e) => log.push(`done ${e.quest}`));
    rpg.game.state.set('rain' as never, true as never);
    rpg.quests.start('after');
    rpg.quests.start('bell');
    expect(rpg.quests.step('bell')).toBe('find');
    rpg.bag.add('key');
    expect(rpg.quests.isAt('bell', 'give')).toBe(true);
    expect(rpg.quests.complete('bell')).toBe(true);
    expect(log).toEqual([
      'start after',
      'start bell',
      'bell wait',
      'bell give',
      'done bell',
      'done after',
    ]);
    expect(rpg.quests.list().map((q) => [q.quest, q.status, q.done])).toEqual([
      ['bell', 'completed', ['find', 'wait', 'give']],
      ['after', 'completed', ['only']],
    ]);
  });

  it('gives the reward once, whatever is called after', () => {
    const rpg = start();
    const { quests } = rpg;
    expect(quests.complete('bell')).toBe(false);
    quests.start('bell');
    expect(quests.advance('bell', 'give')).toBe(true);
    expect(quests.advance('bell', 'find')).toBe(false);
    expect(quests.advance('bell')).toBe(true);
    expect([rpg.money, rpg.bag.count('potion'), rpg.party.member('noor').level]).toEqual([
      150, 3, 3,
    ]);
    expect([quests.complete('bell'), quests.advance('bell'), quests.start('bell')]).toEqual([
      false,
      false,
      false,
    ]);
    expect(rpg.money).toBe(150);
  });

  it('can fail and start again', () => {
    const { quests } = start();
    quests.start('bell');
    expect([quests.fail('bell'), quests.status('bell'), quests.fail('bell')]).toEqual([
      true,
      'failed',
      false,
    ]);
    expect([quests.start('bell'), quests.step('bell')]).toEqual([true, 'find']);
    expect(() => quests.start('bel')).toThrow(/bell/);
    expect(() => quests.advance('bell', 'gve' as never)).toThrow(/give/);
  });

  it('does not act on a save being loaded', () => {
    const rpg = start();
    rpg.quests.start('after');
    const heard = vi.fn();
    rpg.events.on('quest-completed', heard);
    rpg.game.state.restore({
      ...rpg.game.state.capture(),
      'quest:bell': { status: 'completed', step: 'give', order: 2 },
    });
    expect(heard).not.toHaveBeenCalled();
    expect(rpg.quests.status('after')).toBe('active');
  });
});

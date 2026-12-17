// BTL-01 to BTL-05: the battle core, without a screen.
import { describe, expect, it } from 'vitest';
import { defineRpg } from '../src/index';
import {
  Battle,
  BattleError,
  createBattle,
  memberUnit,
  type BattleAction,
  type BattleEvent,
  type BattleOptions,
} from '../src/battle/index';
import { fighter, rpg } from './battle-data';

const exact = { variance: 0 };
const start = (options: Partial<BattleOptions> = {}) =>
  createBattle(rpg, {
    seed: 1,
    party: [fighter('ana', { speed: 12 }), fighter('bo', { speed: 6 })],
    enemies: [fighter('rat', { speed: 9 }), fighter('owl', { speed: 4 })],
    rules: exact,
    ...options,
  });
const of = <T extends BattleEvent['type']>(events: readonly BattleEvent[], type: T) =>
  events.filter((e) => e.type === type) as Extract<BattleEvent, { type: T }>[];
const refusal = (battle: Battle, action: BattleAction) => battle.check(action)?.code;
const guardAll = (battle: Battle, times: number) => {
  const events: BattleEvent[] = [];
  for (let i = 0; i < times && battle.next; i++)
    events.push(...battle.act({ type: 'guard', unit: battle.next.units[0]! }));
  return events;
};

describe('determinism', () => {
  it('replays a log to the same bytes, for every order', () => {
    for (const order of ['speed', 'gauge', 'rounds'] as const) {
      const battle = start({ order, seed: `replay-${order}`, rules: undefined });
      while (battle.next) battle.auto();
      const log = JSON.parse(JSON.stringify(battle.log)) as typeof battle.log;
      const again = Battle.replay(rpg, log);
      expect(JSON.stringify(again.state)).toBe(JSON.stringify(battle.state));
      expect(again.checksum()).toBe(battle.checksum());
      expect(battle.log.actions.length).toBeGreaterThan(5);
    }
  });

  it('continues a saved battle exactly', () => {
    const battle = start({ rules: undefined });
    for (let i = 0; i < 5; i++) battle.auto();
    const saved = JSON.parse(JSON.stringify({ setup: battle.setup, state: battle.state }));
    const resumed = Battle.resume(rpg, saved);
    while (battle.next) battle.auto();
    while (resumed.next) resumed.auto();
    expect(resumed.checksum()).toBe(battle.checksum());
  });

  it('another seed or an entropy action changes the rolls', () => {
    const run = (seed: string, entropy?: string) => {
      const battle = start({ seed, rules: undefined });
      if (entropy) battle.act({ type: 'entropy', value: entropy });
      battle.act({ type: 'attack', unit: 'ana', target: 'rat' });
      return battle.checksum();
    };
    expect(run('a')).toBe(run('a'));
    expect(run('a', 'x')).not.toBe(run('a'));
    expect(run('a', 'x')).not.toBe(run('a', 'y'));
  });
});

describe('turn order (BTL-02)', () => {
  it('speed: everyone once per round, fastest first', () => {
    const battle = start();
    const turns = [battle.next!.units[0]];
    for (const event of guardAll(battle, 7)) if (event.type === 'turn') turns.push(event.unit);
    expect(turns).toEqual(['ana', 'rat', 'bo', 'owl', 'ana', 'rat', 'bo', 'owl']);
    expect(battle.state.round).toBe(2);
    expect(battle.upcoming(5)).toEqual(['owl', 'ana', 'rat', 'bo', 'owl']);
  });

  it('gauge: twice the speed, twice the turns, and the bar says so', () => {
    const battle = start({
      order: 'gauge',
      party: [fighter('ana', { speed: 20 })],
      enemies: [fighter('rat', { speed: 10 })],
    });
    const foreseen = battle.upcoming(9);
    const turns = [battle.next!.units[0]];
    for (const event of guardAll(battle, 8)) if (event.type === 'turn') turns.push(event.unit);
    expect(turns).toEqual(foreseen);
    expect(turns.filter((t) => t === 'ana')).toHaveLength(6);
  });

  it('rounds: commands first, then priority and speed decide', () => {
    const battle = start({ order: 'rounds' });
    expect(battle.next).toEqual({ type: 'choose', units: ['ana', 'bo', 'rat', 'owl'] });
    expect(refusal(battle, { type: 'resolve' })).toBe('not-its-turn');
    battle.act({ type: 'attack', unit: 'bo', target: 'rat' });
    expect(refusal(battle, { type: 'guard', unit: 'bo' })).toBe('not-its-turn');
    battle.act({ type: 'attack', unit: 'ana', target: 'rat' });
    battle.act({ type: 'skill', skill: 'first', unit: 'owl', target: 'bo' });
    const chosen = battle.act({ type: 'guard', unit: 'rat' });
    expect(chosen).toEqual([{ type: 'command', unit: 'rat' }]);
    expect(battle.next).toEqual({ type: 'resolve', units: ['rat', 'owl', 'ana', 'bo'] });
    battle.act({ type: 'resolve' });
    battle.act({ type: 'resolve' });
    expect(battle.unit('bo').hp).toBeLessThan(100);
    // The guard came first: ana's blow is halved.
    const [hit] = of(battle.act({ type: 'resolve' }), 'damage');
    expect(hit!.amount).toBe(7);
  });

  it('rounds: a command aimed at someone who fell goes to the next one', () => {
    const battle = start({
      order: 'rounds',
      enemies: [fighter('rat', { speed: 1 }, { hp: 1 }), fighter('owl', { speed: 1 })],
    });
    battle.act({ type: 'attack', unit: 'ana', target: 'rat' });
    battle.act({ type: 'attack', unit: 'bo', target: 'rat' });
    battle.act({ type: 'auto', unit: 'rat' });
    battle.act({ type: 'guard', unit: 'owl' });
    battle.act({ type: 'resolve' });
    expect(of(battle.act({ type: 'resolve' }), 'defeated')).toHaveLength(1);
    expect(of(battle.act({ type: 'resolve' }), 'damage')[0]!.unit).toBe('owl');
  });

  it('is a draw at the round limit, and when nobody can ever act', () => {
    const limited = start({ maxRounds: 2 });
    guardAll(limited, 50);
    expect(limited.result!.outcome).toBe('draw');
    const stone = [{ status: 'stone' }];
    const stuck = start({
      party: [fighter('ana', {}, { statuses: stone })],
      enemies: [fighter('rat', {}, { statuses: stone })],
      maxRounds: Infinity,
    });
    expect(stuck.result!.outcome).toBe('draw');
  });
});

describe('actions (BTL-03)', () => {
  it('attack: damage, defeat, rewards and the party handed back', () => {
    const battle = createBattle(rpg, {
      seed: 1,
      party: [fighter('ana', { attack: 80 })],
      enemies: ['moth', 'moth'],
      rules: exact,
    });
    expect(battle.state.units.map((u) => u.name)).toEqual(['Ana', 'Lamp moth A', 'Lamp moth B']);
    const events = battle.act({ type: 'attack', unit: 'ana', target: 'moth-1' });
    expect(of(events, 'damage')[0]).toMatchObject({ unit: 'moth-1', amount: 78, hp: 0 });
    expect(of(events, 'defeated')).toEqual([{ type: 'defeated', unit: 'moth-1' }]);
    battle.auto();
    battle.act({ type: 'attack', unit: 'ana', target: 'moth-2' });
    expect(battle.next).toBeUndefined();
    expect(battle.result).toEqual({
      outcome: 'won',
      winner: 'party',
      reason: null,
      rounds: 2,
      rewards: { experience: 24, money: 10, items: [{ item: 'potion', count: 2 }] },
      party: [{ id: 'ana', hp: 95, mp: 30, statuses: [] }],
      itemsUsed: [],
    });
    expect(refusal(battle, { type: 'guard', unit: 'ana' })).toBe('battle-over');
  });

  it('skills cost points, wait between uses, and hit who they should', () => {
    const battle = start();
    const gale = battle.act({ type: 'skill', unit: 'ana', skill: 'gale' });
    expect(of(gale, 'damage').map((e) => e.unit)).toEqual(['rat', 'owl']);
    expect(battle.unit('ana').mp).toBe(24);
    battle.unit('rat').mp = 2;
    expect(battle.check({ type: 'skill', unit: 'rat', skill: 'ember', target: 'ana' })).toEqual({
      code: 'cost',
      message: 'Ember costs 4 MP; Rat has 2.',
    });
    battle.act({ type: 'skill', unit: 'rat', skill: 'rush' });
    guardAll(battle, 2);
    // Hasted, the rat now goes first; its skill needs two turns of rest.
    expect(battle.next!.units).toEqual(['rat']);
    expect(refusal(battle, { type: 'skill', unit: 'rat', skill: 'rush' })).toBe('cooldown');
    const flurry = battle.act({ type: 'skill', unit: 'rat', skill: 'flurry' });
    expect(of(flurry, 'damage').length).toBe(3);
    expect(new Set(of(flurry, 'damage').map((e) => e.unit)).size).toBe(1);
    expect(battle.unit('rat').hp).toBeLessThan(91);
    guardAll(battle, 3);
    expect(refusal(battle, { type: 'skill', unit: 'rat', skill: 'rush' })).toBe('cooldown');
    guardAll(battle, 4);
    expect(refusal(battle, { type: 'skill', unit: 'rat', skill: 'rush' })).toBeUndefined();
  });

  it('items heal, cure, revive and run out', () => {
    const battle = start({
      party: [
        fighter('ana', { speed: 50 }, { hp: 40, statuses: [{ status: 'hush' }] }),
        fighter('bo', {}, { hp: 0 }),
      ],
      items: { potion: 1, tonic: 1, feather: 1, map: 1 },
    });
    expect(refusal(battle, { type: 'item', unit: 'ana', item: 'map' })).toBe('unknown-item');
    expect(refusal(battle, { type: 'skill', unit: 'ana', skill: 'rush' })).toBe('blocked');
    expect(refusal(battle, { type: 'item', unit: 'ana', item: 'potion', target: 'bo' })).toBe(
      'bad-target',
    );
    expect(battle.targets('ana', { type: 'item', item: 'feather' })).toEqual(['bo']);
    const events = battle.act({ type: 'item', unit: 'ana', item: 'potion', target: 'ana' });
    expect(of(events, 'heal')[0]).toMatchObject({ amount: 30, value: 70 });
    guardAll(battle, 2);
    expect(refusal(battle, { type: 'item', unit: 'ana', item: 'potion', target: 'ana' })).toBe(
      'no-item',
    );
    expect(
      of(battle.act({ type: 'item', unit: 'ana', item: 'tonic', target: 'ana' }), 'status-ended'),
    ).toHaveLength(1);
    guardAll(battle, 2);
    battle.act({ type: 'item', unit: 'ana', item: 'feather', target: 'bo' });
    expect(battle.unit('bo').hp).toBe(50);
    battle.act({ type: 'forfeit', side: 'enemies' });
    expect(battle.result!.itemsUsed).toEqual([
      { item: 'potion', count: 1 },
      { item: 'tonic', count: 1 },
      { item: 'feather', count: 1 },
    ]);
    expect(battle.result!.reason).toBe('surrender');
  });

  it('guard halves damage until the next turn; drain gives it back', () => {
    const battle = start();
    battle.act({ type: 'guard', unit: 'ana' });
    battle.unit('rat').hp = 50;
    const events = battle.act({ type: 'skill', unit: 'rat', skill: 'leech', target: 'ana' });
    expect(of(events, 'damage')[0]!.amount).toBe(7);
    expect(of(events, 'heal')[0]).toMatchObject({ unit: 'rat', amount: 3 });
  });

  it('fleeing works at once or gets likelier, and can be forbidden', () => {
    const battle = start({ party: [fighter('ana', { speed: 60 })] });
    const events = battle.act({ type: 'flee', unit: 'ana' });
    expect(of(events, 'flee')[0]!.success).toBe(true);
    expect(battle.result).toMatchObject({ outcome: 'fled', winner: null });
    expect(refusal(start({ flee: false }), { type: 'flee', unit: 'ana' })).toBe('no-flee');
    const coward = start({
      enemies: [fighter('rat', { speed: 90 }, { ai: [{ action: 'flee' }] })],
    });
    coward.auto();
    expect(coward.result).toMatchObject({ outcome: 'won', rewards: { experience: 0 } });
  });

  it('refuses everything that is not allowed, with the reason', () => {
    const battle = start();
    expect(refusal(battle, { type: 'attack', unit: 'rat', target: 'ana' })).toBe('not-its-turn');
    expect(refusal(battle, { type: 'attack', unit: 'ana', target: 'bo' })).toBe('bad-target');
    expect(refusal(battle, { type: 'attack', unit: 'ana' })).toBe('target-needed');
    expect(refusal(battle, { type: 'attack', unit: 'ana', target: 'zed' })).toBe('unknown-unit');
    expect(refusal(battle, { type: 'attack', unit: 'zed', target: 'rat' })).toBe('unknown-unit');
    expect(refusal(battle, { type: 'move', unit: 'ana', to: { column: 0, row: 0 } })).toBe(
      'no-board',
    );
    expect(refusal(battle, { type: 'end-phase', side: 'party' })).toBe('not-its-turn');
    expect(refusal(battle, { type: 'dance', unit: 'ana' } as unknown as BattleAction)).toBe(
      'bad-action',
    );
    expect(
      refusal(battle, { type: 'skill', unit: 'ana', skill: 'constructor', target: 'rat' }),
    ).toBe('unknown-skill');
    const before = battle.checksum();
    expect(() => battle.act({ type: 'attack', unit: 'ana', target: 'bo' })).toThrow(BattleError);
    expect(battle.checksum()).toBe(before);
    expect(battle.log.actions).toEqual([]);
  });

  it('takes a custom damage formula', () => {
    const battle = start({ rules: { ...exact, damage: ({ attack }) => attack * 2 } });
    const events = battle.act({ type: 'attack', unit: 'ana', target: 'rat' });
    expect(of(events, 'damage')[0]!.amount).toBe(40);
  });
});

describe('statuses and elements (BTL-04)', () => {
  it('poison hurts at each turn of its bearer, then ends; what persists is handed back', () => {
    const battle = start();
    battle.act({ type: 'skill', unit: 'ana', skill: 'venom', target: 'owl' });
    expect(battle.unit('owl').statuses).toEqual([{ status: 'poison', turns: 3 }]);
    const events = guardAll(battle, 18);
    const hurts = of(events, 'damage').filter((e) => e.unit === 'owl');
    expect(hurts.map((e) => [e.amount, e.status, e.source])).toEqual(
      Array(3).fill([10, 'poison', null]),
    );
    expect(of(events, 'status-ended').map((e) => e.status)).toEqual(['poison']);
    const party = start({
      party: [fighter('ana', {}, { statuses: [{ status: 'poison' }, { status: 'haste' }] })],
    });
    party.act({ type: 'forfeit', side: 'party' });
    expect(party.result!.party[0]!.statuses).toEqual([{ status: 'poison' }]);
  });

  it('sleep loses two turns, damage wakes up, immunity resists', () => {
    const battle = start({ enemies: [fighter('rat', { speed: 9 }), 'mirror'] });
    battle.act({ type: 'skill', unit: 'ana', skill: 'lull', target: 'rat' });
    expect(battle.next!.units).toEqual(['bo']);
    const resisted = battle.act({ type: 'skill', unit: 'bo', skill: 'lull', target: 'mirror' });
    expect(of(resisted, 'status-resisted')).toHaveLength(1);
    battle.auto();
    const woken = battle.act({ type: 'attack', unit: 'ana', target: 'rat' });
    expect(of(woken, 'status-ended')[0]).toMatchObject({ status: 'sleep' });
    expect(battle.next!.units).toEqual(['rat']);
  });

  it('haste changes the order and cancels slow', () => {
    const battle = start({
      party: [fighter('ana', { speed: 12 }, { statuses: [{ status: 'slow' }] })],
      enemies: [fighter('rat', { speed: 9 })],
    });
    expect(battle.next!.units).toEqual(['rat']);
    battle.act({ type: 'guard', unit: 'rat' });
    const events = battle.act({ type: 'skill', unit: 'ana', skill: 'rush' });
    expect(of(events, 'status-ended')[0]).toMatchObject({ status: 'slow' });
    expect(battle.stats('ana').speed).toBe(24);
    expect(battle.next!.units).toEqual(['ana']);
  });

  it('weak, resist, immune, absorb and reflect', () => {
    const amounts = (enemy: string, skill: 'ember' | 'gale') => {
      const battle = start({ party: [fighter('ana', { magic: 40, speed: 99 })], enemies: [enemy] });
      const target = battle.units('enemies')[0]!.id;
      if (skill === 'gale') battle.unit(target).hp -= 20;
      const events = battle.act({ type: 'skill', unit: 'ana', skill, target });
      return events.filter((e) => ['damage', 'heal', 'no-effect'].includes(e.type));
    };
    expect(amounts('moth', 'ember')[0]).toMatchObject({ affinity: 'weak', amount: 70 });
    expect(amounts('golem', 'ember')).toEqual([
      { type: 'no-effect', unit: 'golem', affinity: 'immune' },
    ]);
    expect(amounts('golem', 'gale')[0]).toMatchObject({ type: 'heal', amount: 20 });
    expect(amounts('mirror', 'gale')[0]).toMatchObject({ affinity: 'resist', amount: 14 });
    expect(amounts('mirror', 'ember')[1]).toMatchObject({
      type: 'damage',
      unit: 'ana',
      amount: 48,
    });
  });

  it('one more: a weakness knocks down once and gives another turn', () => {
    const battle = start({
      oneMore: true,
      enemies: [fighter('rat', {}, { affinities: { fire: 'weak' } }), fighter('owl')],
    });
    const ember = { type: 'skill', unit: 'ana', skill: 'ember', target: 'rat' } as const;
    const first = battle.act(ember);
    expect(of(first, 'down')).toHaveLength(1);
    expect(of(first, 'one-more')).toHaveLength(1);
    expect(battle.next!.units).toEqual(['ana']);
    const second = battle.act(ember);
    expect(of(second, 'one-more')).toHaveLength(0);
    expect(battle.next!.units).toEqual(['rat']);
    expect(battle.unit('rat').down).toBe(false);
  });

  it('critical hits and misses follow their chances', () => {
    const battle = start({ party: [fighter('ana', { critical: 100, speed: 99 })] });
    expect(
      of(battle.act({ type: 'attack', unit: 'ana', target: 'rat' }), 'damage')[0],
    ).toMatchObject({ critical: true, amount: 22 });
    const ghost = start({ enemies: [fighter('rat', { evasion: 100 })] });
    expect(of(ghost.act({ type: 'attack', unit: 'ana', target: 'rat' }), 'miss')).toHaveLength(1);
    expect(ghost.forecast('bo', { type: 'attack' }, 'rat')).toEqual({
      hit: 0,
      min: 15,
      max: 15,
      critical: 0,
      affinity: null,
    });
  });
});

describe('enemy AI (BTL-05)', () => {
  const duel = (ai: BattleOptions['enemies'][number], rules = {}) =>
    start({
      party: [fighter('ana', { speed: 1 }), fighter('bo', { speed: 1 }, { hp: 30 })],
      enemies: [ai],
      rules: { ...exact, ...rules },
    });

  it('follows conditions, weights and preferences', () => {
    const table = duel(
      fighter(
        'rat',
        { speed: 50 },
        {
          ai: [
            { skill: 'lull', weight: 0 },
            { skill: 'venom', when: { targetWithout: 'poison' }, prefer: 'weakest' },
            { action: 'guard', weight: 1, when: { hpBelow: 30 } },
          ],
        },
      ),
    );
    const [action] = of(table.auto(), 'action');
    expect(action).toMatchObject({ action: { type: 'skill', skill: 'venom', target: 'bo' } });
    guardAll(table, 2);
    expect(of(table.auto(), 'action')[0]).toMatchObject({ targets: ['ana'] });
    guardAll(table, 2);
    // Everyone is poisoned and it is healthy: no rule fits, it guards.
    expect(of(table.auto(), 'guard')).toHaveLength(1);
  });

  it('weights are chances', () => {
    let guards = 0;
    for (let seed = 0; seed < 200; seed++) {
      const battle = start({
        seed,
        party: [fighter('ana', { speed: 1 })],
        enemies: [fighter('rat', { speed: 50 }, { ai: [{ weight: 3 }, { action: 'guard' }] })],
      });
      guards += of(battle.auto(), 'guard').length;
    }
    expect(guards).toBeGreaterThan(30);
    expect(guards).toBeLessThan(70);
  });

  it('accepts a function, replays with it, and reports a bad one', () => {
    const rules = {
      ai: {
        bully: ({ battle }: { battle: Battle }) => ({
          type: 'attack' as const,
          unit: 'rat',
          target: battle.units('party').at(-1)!.id,
        }),
        broken: () => ({ type: 'attack' as const, unit: 'rat', target: 'rat' }),
      },
    };
    const battle = duel(fighter('rat', { speed: 50 }, { ai: 'bully' }), rules);
    expect(of(battle.auto(), 'damage')[0]!.unit).toBe('bo');
    expect(() => duel(fighter('rat', { speed: 50 }, { ai: 'broken' }), rules).auto()).toThrow(
      /rules refuse/,
    );
    expect(() => duel(fighter('rat', { speed: 50 }, { ai: 'missing' })).auto()).toThrow(
      /not in the battle's rules/,
    );
  });
});

describe('setup', () => {
  it('reports unknown names with the closest one', () => {
    expect(() => start({ enemies: ['moht'] })).toThrow(/Did you mean "moth"/);
    expect(() =>
      defineRpg({ items: { a: { name: 'A', equip: { slot: 'x', skills: ['zap'] } } } }),
    ).toThrow(/The item "a" uses the skill "zap"/);
    expect(() => start({ party: [fighter('rat')] })).toThrow(/Two units have the id/);
    expect(() => start({ order: 'rounds', oneMore: true })).toThrow(/"rounds" order/);
  });

  it('makes units from saved members, equipment included', () => {
    const unit = memberUnit(rpg, {
      id: 'noor',
      actor: 'noor',
      level: 3,
      experience: 0,
      hp: 999,
      mp: 5,
      skills: ['mend'],
      equipment: { weapon: 'saber' },
      statuses: [],
    });
    expect(unit).toMatchObject({
      name: 'Noor',
      hp: 60,
      mp: 5,
      attack: 'shot',
      skills: ['ember', 'mend', 'venom'],
      stats: { attack: 26 },
    });
  });
});

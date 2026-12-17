// BTL-09: two machines, one battle, over the simulated network of @blacklight/net.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SimulatedNetwork, type NetworkConditions } from '@blacklight/net/testing';
import type { OnlineMatch } from '@blacklight/net';
import { Battle, type BattleAction, type BattleOptions } from '../src/battle/index';
import { Duel, type DuelOptions } from '../src/online/index';
import { sha256 } from '../src/online/sha256';
import { fighter, rpg } from './battle-data';

const TICK = 1000 / 60;
const BAD: NetworkConditions = { latency: 150, jitter: 30, loss: 0.02, duplicate: 0.01 };
const team = (ids: string[]) => ({
  units: ids.map((id, i) => fighter(id, { speed: 8 + i * 3 }, { affinities: { fire: 'weak' } })),
  items: { potion: 2 },
});

interface Setup {
  network?: NetworkConditions;
  battle?: BattleOptions extends infer T
    ? Partial<Pick<T & BattleOptions, 'order' | 'oneMore' | 'board'>>
    : never;
  options?: Partial<DuelOptions>;
  spectators?: number;
  /** Lets a test stand between a machine and the network. */
  tap?: (match: OnlineMatch) => void;
}

function setup({ network = BAD, battle, options, spectators = 0, tap }: Setup = {}) {
  const net = new SimulatedNetwork(network);
  const matches = net.matches({ players: 2, spectators });
  for (const match of matches) tap?.(match);
  const duels = matches.map(
    (match, i) =>
      new Duel(match, {
        data: rpg,
        team: i < 2 ? team(i === 0 ? ['ana', 'bo'] : ['cy', 'dee']) : undefined,
        battle,
        ...options,
      }),
  );
  const run = (steps: number, act: () => void = () => {}) => {
    for (let i = 0; i < steps; i++) {
      net.advance(TICK);
      act();
      for (const duel of duels) duel.poll(TICK);
    }
  };
  return { net, duels, run };
}

/** Picks something legal, differently on each machine. */
function bot(duel: Duel, seed: { n: number }): void {
  const [unit] = duel.waiting();
  if (!unit) return;
  seed.n = (seed.n * 48271) % 2147483647;
  const { battle } = duel;
  const foes = battle.targets(unit, { type: 'attack' });
  const options: BattleAction[] = [
    ...foes.map((target) => ({ type: 'attack' as const, unit, target })),
    ...foes.map((target) => ({ type: 'skill' as const, unit, skill: 'venom', target })),
    ...foes.map((target) => ({ type: 'skill' as const, unit, skill: 'ember', target })),
    { type: 'skill', unit, skill: 'gale' },
    { type: 'item', unit, item: 'potion', target: unit },
    { type: 'guard', unit },
  ];
  const legal = options.filter((action) => !battle.check(action));
  duel.choose([legal[seed.n % legal.length]!]);
}

describe('duels', () => {
  it('hashes like everybody else', () => {
    for (const text of [
      '',
      'abc',
      'é'.repeat(40),
      'x'.repeat(55),
      'x'.repeat(56),
      'y'.repeat(1000),
    ])
      expect(sha256(text)).toBe(createHash('sha256').update(text).digest('hex'));
  });

  for (const order of ['speed', 'gauge', 'rounds'] as const)
    it(`${order}: both machines play the same battle to the end (150 ms, 2 % loss)`, () => {
      const { duels, run, net } = setup({ battle: { order, oneMore: order !== 'rounds' } });
      const seeds = [{ n: 11 }, { n: 99 }];
      const history = duels.map(() => [] as number[]);
      duels.forEach((duel, i) =>
        duel.events.on('step', () => history[i]!.push(duel.battle.checksum())),
      );
      let steps = 0;
      while (duels.some((duel) => !duel.ended) && steps++ < 400)
        run(60, () => duels.forEach((duel, i) => bot(duel, seeds[i]!)));
      const [a, b] = duels as [Duel, Duel];
      expect(a.ended).not.toBeNull();
      expect(a.ended!.reason).toBeNull();
      expect(b.ended).toEqual({ ...a.ended, won: !a.ended!.won });
      expect(history[0]!.length).toBeGreaterThan(10);
      expect(history[1]).toEqual(history[0]);
      expect(b.battle.checksum()).toBe(a.battle.checksum());
      expect(JSON.stringify(b.battle.log)).toBe(JSON.stringify(a.battle.log));
      expect(JSON.stringify(Battle.replay(rpg, a.battle.log).state)).toBe(
        JSON.stringify(a.battle.state),
      );
      expect(net.stats.lost).toBeGreaterThan(0);
    });

  it('a spectator sees the same battle', () => {
    const { duels, run } = setup({ spectators: 1 });
    run(1200, () => duels.slice(0, 2).forEach((duel, i) => bot(duel, { n: i + 5 })));
    expect(duels[2]!.side).toBeNull();
    const played = duels[2]!.battle.log.actions;
    expect(played.length).toBeGreaterThan(4);
    const common = Math.min(played.length, duels[0]!.battle.log.actions.length);
    expect(duels[0]!.battle.log.actions.slice(0, common)).toEqual(played.slice(0, common));
  });

  it('never shows a command before both are fixed', () => {
    const sent: string[] = [];
    const { duels, run } = setup({
      network: { latency: 50 },
      battle: { order: 'rounds' },
      tap: (match) => {
        const { send } = match.transport;
        match.transport.send = (data, to) => {
          if (match.self === 1) sent.push(new TextDecoder().decode(data));
          send(data, to);
        };
      },
    });
    run(60);
    sent.length = 0;
    const [a, b] = duels as [Duel, Duel];
    a.choose([{ type: 'skill', unit: '1:ana', skill: 'gale' }]);
    a.choose([{ type: 'guard', unit: '1:bo' }]);
    expect(a.waiting()).toEqual([]);
    run(120);
    expect(sent.join()).not.toContain('gale');
    expect(b.waiting()).toEqual(['2:cy', '2:dee']);
    expect(b.battle.state.commands).toEqual([]);
    for (const unit of b.waiting()) b.choose([{ type: 'guard', unit }]);
    run(60);
    expect(sent.join()).toContain('gale');
    expect(b.battle.unit('1:ana').mp).toBe(24);
  });

  /** Changes what player 2 says, once the battle runs. */
  const forged = (change: (move: Record<string, unknown>) => Record<string, unknown>) => {
    const game = setup({ network: { latency: 20 } });
    const [a, b] = game.duels as [Duel, Duel];
    game.run(60);
    // The session is private: a cheater has no such scruple.
    const { session } = b as unknown as { session: { submit(move: unknown): void } };
    const submit = session.submit.bind(session);
    session.submit = (move) => submit(change(move as Record<string, unknown>));
    game.run(60, () => a.waiting().length && a.choose([{ type: 'guard', unit: a.waiting()[0]! }]));
    game.run(60, () => b.waiting().length && b.choose([{ type: 'guard', unit: b.waiting()[0]! }]));
    game.run(60);
    return a;
  };

  it('a decision changed after its fingerprint loses the duel', () => {
    const a = forged((move) => ('v' in move ? { ...move, v: '[{"type":"wait"}]' } : move));
    expect(a.ended).toEqual({ winner: 'party', won: true, reason: 'invalid' });
    expect(a.battle.result).toMatchObject({ outcome: 'won', reason: 'invalid' });
  });

  /** A cheater whose fingerprints are right but whose decisions are not its to make. */
  const dishonest = (decision: unknown, options: Partial<DuelOptions> = {}) => {
    const game = setup({ network: { latency: 20 }, options });
    const [a, b] = game.duels as [Duel, Duel];
    game.run(60);
    (b as unknown as { decision(): unknown }).decision = () => decision;
    game.run(120, () => a.waiting().length && a.choose([{ type: 'guard', unit: a.waiting()[0]! }]));
    return a.ended;
  };

  it('somebody else’s unit, an illegal action or nonsense loses the duel', () => {
    const lost = { winner: 'party', won: true, reason: 'invalid' };
    expect(dishonest([{ type: 'attack', unit: '1:ana', target: '1:bo' }])).toEqual(lost);
    expect(dishonest([{ type: 'forfeit', side: 'party' }])).toEqual(lost);
    expect(dishonest([{ type: 'entropy', value: 'mine' }])).toEqual(lost);
    expect(dishonest([{ type: 'attack', unit: '2:dee', target: '2:cy' }])).toEqual(lost);
    expect(dishonest([null])).toEqual(lost);
    expect(dishonest('hello')).toEqual(lost);
    expect(dishonest(null)).toEqual(lost);
  });

  it('refuses a team the game does not allow', async () => {
    const strong = setup({
      options: {
        accept: ({ units }) =>
          units.some((u) => (u.stats.attack ?? 0) > 20) ? 'Too strong.' : undefined,
      },
    });
    expect(strong.duels[0]!.ended).toBeNull();
    const net = new SimulatedNetwork();
    const [one, two] = net.matches({ players: 2 });
    const bad = { units: [{ ...fighter('cy'), stats: { maxHp: 1e9 } }] };
    const duels = [
      new Duel(one!, { data: rpg, team: team(['ana']) }),
      new Duel(two!, { data: rpg, team: bad }),
    ];
    for (let i = 0; i < 30; i++) {
      net.advance(TICK);
      for (const duel of duels) duel.poll();
    }
    expect(duels[0]!.ended).toEqual({ winner: 'party', won: true, reason: 'invalid' });
    await expect(duels[0]!.ready).rejects.toThrow(/stats.maxHp must be a whole number/);
  });

  it('a disconnect ends the battle for both, wherever it happens', async () => {
    const { net, duels, run } = setup();
    run(120);
    const [a, b] = duels as [Duel, Duel];
    const shown = a.next().then(async (first) => [...first, ...(await a.next())]);
    net.disconnect(2);
    b.connectionLost();
    run(5);
    expect(a.ended).toEqual({ winner: 'party', won: true, reason: 'disconnected' });
    expect(b.ended).toEqual({ winner: 'party', won: false, reason: 'disconnected' });
    expect(a.battle.result).toMatchObject({ outcome: 'won', reason: 'disconnected' });
    expect((await shown).at(-1)?.events.at(-1)?.type).toBe('end');
    expect(await a.next()).toEqual([]);

    const early = setup();
    early.net.disconnect(1);
    early.run(5);
    expect(early.duels[1]!.ended).toEqual({ winner: 'enemies', won: true, reason: 'disconnected' });
    await expect(early.duels[1]!.ready).rejects.toThrow(/before it started \(disconnected\)/);
  });

  it('plays for a player who thinks too long, and beats one who went silent', () => {
    const slow = setup({ options: { turnTime: 1000, patience: 2000 } });
    slow.run(60 * 20);
    expect(slow.duels[0]!.ended?.reason ?? null).toBeNull();
    expect(slow.duels[0]!.battle.log.actions.length).toBeGreaterThan(6);

    const { net, duels } = setup({ options: { turnTime: 1000, patience: 2000 } });
    for (let i = 0; i < 60 * 10; i++) {
      net.advance(TICK);
      duels[0]!.poll(TICK);
      if (i < 60) duels[1]!.poll(TICK);
    }
    expect(duels[0]!.ended).toEqual({ winner: 'party', won: true, reason: 'timeout' });
  });

  it('gives up cleanly, and refuses bad choices before sending them', () => {
    const { duels, run } = setup({ network: {} });
    run(30);
    const [a, b] = duels as [Duel, Duel];
    const mover = [a, b].find((duel) => duel.waiting().length > 0)!;
    const unit = mover.waiting()[0]!;
    expect(() => mover.choose([{ type: 'attack', unit, target: unit }])).toThrow(/standing enemy/);
    expect(mover.waiting()).toEqual([unit]);
    mover.surrender();
    run(30);
    expect(a.ended!.reason).toBe('surrender');
    expect(a.ended!.winner).toBe(b.ended!.winner);
    expect(mover.ended!.won).toBe(false);
  });

  it('works on a board, in phases', () => {
    const board = { columns: 6, rows: 2, terrain: Array<string>(12).fill('plain') };
    const cells = {
      party: [
        { column: 0, row: 0 },
        { column: 0, row: 1 },
      ],
      enemies: [
        { column: 5, row: 0 },
        { column: 5, row: 1 },
      ],
    };
    const { duels, run } = setup({ battle: { board }, options: { cells } });
    run(60 * 200, () => {
      for (const duel of duels) {
        const [unit] = duel.waiting();
        if (!unit) continue;
        const { battle } = duel;
        const reach = battle.moveRange(unit);
        const spot = reach.find((c) => battle.targets(unit, { type: 'attack' }, c).length > 0);
        const here = battle.unit(unit).cell!;
        const walk = (c: { column: number; row: number }): BattleAction[] =>
          c.column === here.column && c.row === here.row
            ? []
            : [{ type: 'move', unit, to: { column: c.column, row: c.row } }];
        if (!spot) {
          const centre = [...reach].sort(
            (p, q) => Math.abs(p.column - 2.5) - Math.abs(q.column - 2.5),
          );
          duel.choose([...walk(centre[0]!), { type: 'wait', unit }]);
        } else {
          const target = battle.targets(unit, { type: 'attack' }, spot)[0]!;
          duel.choose([...walk(spot), { type: 'attack', unit, target }]);
        }
      }
    });
    const [a, b] = duels as [Duel, Duel];
    expect(a.ended).toMatchObject({ reason: null });
    expect(a.battle.checksum()).toBe(b.battle.checksum());
  });
});

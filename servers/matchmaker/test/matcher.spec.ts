// MM-01, MM-02: who plays with whom, for very different settings.
import { Random } from '@blacklight/core';
import { describe, expect, it } from 'vitest';
import type { ModeConfig } from '../src';
import { resolveConfig } from '../src/config';
import { makeGroups, type Round, type Ticket } from '../src/matcher';
import { defaultRate } from '../src/rules';

const regions = { eu: 'ws://eu', us: 'ws://us', asia: 'ws://asia' };
const mode = (options: ModeConfig) =>
  resolveConfig({ regions, games: { g: { m: options } } })
    .games!.get('g')!
    .get('m')!;

const NOW = 1_000_000;
let ids = 0;
interface Party extends Partial<Omit<Ticket, 'regions' | 'since'>> {
  waited?: number;
  at?: { [region: string]: number };
}
const party = ({ waited = 0, at = { eu: 20 }, ...rest }: Party = {}): Ticket => ({
  player: `p${++ids}`,
  party: 1,
  rating: 1000,
  roles: undefined,
  attributes: {},
  front: false,
  regions: new Map(Object.entries(at)),
  since: NOW - waited * 1000,
  ...rest,
});
const match = (tickets: Ticket[], options: ModeConfig, round: Partial<Round> = {}) =>
  makeGroups(tickets, { mode: mode(options), name: 'm', now: NOW, ...round });

describe('size', () => {
  it('serves the longest wait first and keeps parties whole', () => {
    const list = [5, 4, 3, 2, 1].map((waited) => party({ waited }));
    const groups = match(list, { players: 2, weights: { wait: 5 } });
    expect(groups.map((g) => g.players)).toEqual([2, 2]);
    expect(groups.flatMap((g) => g.tickets)).not.toContain(list[4]);
    const sizes = [3, 2, 2].map((n) => party({ party: n }));
    expect(match(sizes, { players: 4 }).map((g) => g.tickets)).toEqual([[sizes[1], sizes[2]]]);
  });

  it('waits, starts smaller or adds bots when too few come', () => {
    const list = [40, 5, 1].map((waited) => party({ waited }));
    expect(match(list, { players: 8 })).toEqual([]);
    const [smaller] = match(list, { players: 8, min: 3 });
    expect(smaller).toMatchObject({ players: 3, bots: [] });
    expect(match(list, { players: 8, min: 4 })).toEqual([]);
    expect(match(list, { players: 8, min: 3, tooFew: { then: 'start', after: 41 } })).toEqual([]);
    const [filled] = match([party({ waited: 31 })], { players: 4, tooFew: 'bots' });
    expect(filled).toMatchObject({ players: 1, bots: [{}, {}, {}] });
  });
});

describe('skill and latency', () => {
  it('accepts more with the wait, for both sides', () => {
    const skill: ModeConfig = {
      skill: {
        steps: [
          [0, 50],
          [15, 200],
          [60, 'any'],
        ],
      },
    };
    const pair = (a: number, b: number) =>
      match([party({ waited: a }), party({ rating: 1200, waited: b })], skill).length;
    expect([pair(0, 0), pair(60, 3), pair(15, 15), pair(60, 60)]).toEqual([0, 0, 1, 1]);
    const far = [party(), party({ rating: 9000 })];
    expect([match(far, {}).length, match(far, { skill: false }).length]).toEqual([0, 1]);
  });

  it('prefers the closest rating, or the longest wait, by the weights', () => {
    const near = party({ rating: 1010 });
    const old = party({ rating: 1090, waited: 50 });
    const list = [party({ waited: 60 }), near, old];
    const chosen = (weights: ModeConfig['weights']) => match(list, { skill: 100, weights })[0]!;
    expect(chosen({ wait: 0 }).tickets).toContain(near);
    expect(chosen({ wait: 5 }).tickets).toContain(old);
  });

  it('opens farther regions with the wait, never past the most, and always the closest', () => {
    const latency: ModeConfig = {
      latency: {
        steps: [
          [0, 60],
          [20, 150],
        ],
      },
    };
    const eu = (waited: number) => party({ at: { eu: 20, us: 110 }, waited });
    const us = (waited: number) => party({ at: { us: 20, eu: 110 }, waited });
    expect(match([eu(0), us(0)], latency)).toEqual([]);
    expect(match([eu(0), us(20)], latency)[0]!.region).toBe('eu');
    expect(match([eu(20), us(20)], { ...latency, maxLatency: 100 })).toEqual([]);
    const remote = () => party({ at: { eu: 300 } });
    expect(match([remote(), remote()], latency)).toHaveLength(1);
    // The region where the worst placed is best off.
    const spread = [party({ at: { eu: 10, us: 50 } }), party({ at: { eu: 59, us: 40 } })];
    expect(match(spread, latency)[0]!.region).toBe('us');
    expect(match([eu(0), eu(0)], { ...latency, regions: ['us'] })[0]!.region).toBe('us');
  });
});

describe('teams', () => {
  it('balances them, within the tolerance', () => {
    const list = [1400, 1300, 1100, 1000].map((rating) => party({ rating }));
    const base: ModeConfig = { teams: [2, 2], skill: 'any' };
    const [group] = match(list, base);
    const teams = new Map(group!.tickets.map((t, i) => [t.rating, group!.teams![i]![0]]));
    expect(teams.get(1400)).toBe(teams.get(1000));
    expect(group!.candidate.balance).toBe(0);
    const uneven = [1400, 1000, 1000, 1000].map((rating) => party({ rating }));
    expect(match(uneven, { ...base, balance: 100 })).toEqual([]);
    expect(match(uneven, { ...base, balance: 200 })).toHaveLength(1);
  });

  it('keeps a party in one team, or may split it', () => {
    const list = [party({ party: 2 }), party(), party()];
    const [together] = match(list, { teams: [2, 2] });
    const duo = together!.tickets.indexOf(list[0]!);
    expect(new Set(together!.teams![duo]).size).toBe(1);
    const strong = [party({ party: 2, rating: 1400 }), party(), party()];
    const [split] = match(strong, { teams: [2, 2], skill: 'any', party: { together: 'match' } });
    expect(new Set(split!.teams![split!.tickets.indexOf(strong[0]!)]).size).toBe(2);
  });

  it('holds parties against solo players back as long as asked', () => {
    const rule: ModeConfig = {
      teams: [2, 2],
      party: {
        difference: {
          steps: [
            [0, 0],
            [30, 1],
          ],
        },
      },
    };
    const mixed = (waited: number) => [
      party({ party: 2, waited }),
      party({ waited }),
      party({ waited }),
    ];
    expect(match(mixed(0), rule)).toEqual([]);
    expect(match(mixed(30), rule)).toHaveLength(1);
    expect(match([party({ party: 2 }), party({ party: 2 })], rule)).toHaveLength(1);
  });

  it('gives each team its roles, and the bots those left', () => {
    const rule: ModeConfig = { teams: [2, 2], roles: { tank: 1, healer: 1 } };
    const as = (...roles: string[]) => party({ roles: [roles] });
    const list = [as('tank', 'healer'), as('tank'), as('tank', 'healer'), as('tank')];
    const [group] = match(list, rule);
    for (const team of [0, 1]) {
      const own = group!.roles!.flatMap((r, i) => (group!.teams![i]![0] === team ? r : []));
      expect(own.sort()).toEqual(['healer', 'tank']);
    }
    group!.tickets.forEach((t, i) => expect(t.roles![0]).toContain(group!.roles![i]![0]));
    expect(match([as('tank'), as('tank'), as('tank'), as('healer')], rule)).toEqual([]);
    const alone = party({ roles: [['healer']], waited: 60 });
    const [bots] = match([alone], { ...rule, tooFew: 'bots' });
    expect(bots!.bots.map((b) => b.role).sort()).toEqual(['healer', 'tank', 'tank']);
  });
});

describe('opponents met recently and custom rules', () => {
  it('avoids them, or prefers them', () => {
    const me = party({ waited: 9 });
    const known = party();
    const list = [me, known, party({ rating: 1060 })];
    const met = (a: string, b: string) =>
      Number(new Set([a, b, me.player, known.player]).size === 2);
    const against = (opponents: 'avoid' | 'prefer' | 'ignore') =>
      match(list, { recent: { opponents } }, { met })[0]!.tickets.includes(known);
    expect([against('avoid'), against('prefer'), against('ignore')]).toEqual([false, true, true]);
  });

  it('lets the developer refuse and score matches', () => {
    const speaks = (language: string, rating = 1000) => party({ attributes: { language }, rating });
    const list = [speaks('fr'), speaks('en'), speaks('fr', 1050), speaks('en', 1050)];
    const same: ModeConfig = {
      rule: ({ parties: [a, b] }) => a!.attributes.language === b!.attributes.language,
    };
    const groups = match(list, same);
    expect(groups.map((g) => g.tickets.map((t) => t.attributes.language))).toEqual([
      ['fr', 'fr'],
      ['en', 'en'],
    ]);
    // The widest gap wins.
    const wide = match(list.slice(0, 3), { rule: ({ skillGap }) => skillGap });
    expect(wide[0]!.candidate).toMatchObject({ skillGap: 50, score: 50 });
    const errors: unknown[] = [];
    const broken: ModeConfig = {
      rule: () => {
        throw new Error('oops');
      },
    };
    expect(match(list, broken, { onRuleError: (e) => errors.push(e) })).toEqual([]);
    expect(String(errors[0])).toContain('oops');
  });
});

describe('every setting at once', () => {
  it('never breaks a rule on random queues', () => {
    const random = new Random('queues');
    for (let round = 0; round < 150; round++) {
      const teams = random.pick([undefined, [2, 2], [4, 4], [3, 2, 2], [1, 4]]);
      const bots = random.chance(0.3);
      const options: ModeConfig = {
        ...(teams ? { teams } : { players: random.int(2, 8) }),
        skill: random.pick([
          false,
          'any',
          100,
          {
            curve: [
              [0, 50],
              [60, 500],
            ],
          },
        ]),
        latency: random.pick([
          'any',
          80,
          {
            steps: [
              [0, 60],
              [30, 200],
            ],
          },
        ]),
        maxLatency: 180,
        balance: random.pick(['any', 60]),
        party: {
          together: random.pick(['team', 'match']),
          difference: random.pick([
            'any',
            {
              steps: [
                [0, 0],
                [40, 2],
              ],
            },
          ]),
        },
        tooFew: bots ? 'bots' : random.pick(['wait', 'start']),
      };
      const m = mode(options);
      const list = Array.from({ length: random.int(0, 40) }, () =>
        party({
          party: random.int(1, Math.min(3, m.party.max)),
          rating: random.int(600, 1400),
          at: random.pick<{ [region: string]: number }>([
            { eu: 20, us: 100 },
            { us: 30 },
            { eu: 150, us: 160, asia: 20 },
          ]),
          waited: random.int(0, 80),
        }),
      );
      const groups = match(list, options);
      const used = groups.flatMap((g) => g.tickets);
      expect(new Set(used).size).toBe(used.length);
      for (const g of groups) {
        const size = g.tickets.reduce((n, t) => n + t.party, 0);
        expect(size).toBe(g.players);
        expect(size).toBeGreaterThanOrEqual(m.min);
        expect(size + g.bots.length).toBeLessThanOrEqual(m.players);
        if (bots) expect(size + g.bots.length).toBe(m.players);
        for (const t of g.tickets) {
          const waited = (NOW - t.since) / 1000;
          const latency = t.regions.get(g.region)!;
          expect(latency).toBeLessThanOrEqual(180);
          const best = Math.min(...t.regions.values());
          expect(latency).toBeLessThanOrEqual(Math.max(best, m.latency(waited)));
          for (const o of m.skill ? g.tickets : [])
            expect(Math.abs(o.rating - t.rating)).toBeLessThanOrEqual(m.skill!(waited));
          if (teams) expect(g.candidate.balance).toBeLessThanOrEqual(m.balance(waited));
        }
        if (!teams) continue;
        const seats = [...g.teams!.flat(), ...g.bots.map((b) => b.team!)];
        teams.forEach((n, team) => {
          const there = seats.filter((s) => s === team).length;
          if (bots || size === m.players) expect(there).toBe(n);
          else expect(there).toBeGreaterThan(0);
        });
        if (m.party.together === 'team')
          for (const own of g.teams!) expect(new Set(own).size).toBe(1);
      }
    }
  });

  it('stays fast with five thousand players nobody can match', () => {
    const crowd = Array.from({ length: 5000 }, (_, i) => party({ rating: i * 3, waited: i % 30 }));
    const start = performance.now();
    match(crowd, { players: 8, skill: 10 });
    match(crowd, { teams: [4, 4] });
    // Generous: the point is that it does not compare everybody with everybody.
    expect(performance.now() - start).toBeLessThan(10_000);
  }, 20_000);
});

describe('ratings', () => {
  const rating = mode({ rating: { placement: { matches: 5, change: 80 } } }).rating;
  it('moves more during placement, and by team', () => {
    const duel = { mode: 'm', ratings: [1000, 1000], places: [1, 2], teams: undefined };
    expect(defaultRate({ ...duel, played: [9, 9] }, rating)).toEqual([1016, 984]);
    expect(defaultRate({ ...duel, played: [0, 9] }, rating)).toEqual([1040, 984]);
    const teams = {
      mode: 'm',
      ratings: [1200, 800, 1000, 1000],
      places: [1, 1, 2, 2],
      played: [9, 9, 9, 9],
      teams: [0, 0, 1, 1],
    };
    expect(defaultRate(teams, rating)).toEqual([1216, 816, 984, 984]);
  });
});

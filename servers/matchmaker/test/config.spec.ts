// MM-03: what a developer may write, and what is said when it is wrong.
import { describe, expect, it } from 'vitest';
import { defineMatchmaker, type ModeConfig, type Widening } from '../src';
import { resolveConfig } from '../src/config';
import { PRESETS } from '../src/presets';

const regions = { eu: 'ws://eu', us: 'ws://us' };
const mode = (options: ModeConfig) =>
  resolveConfig({ regions, games: { g: { m: options } } })
    .games!.get('g')!
    .get('m')!;
const problem = (options: object) => () => mode(options as ModeConfig);

describe('configuration', () => {
  it('works without any', () => {
    const { regions: all, games, anyMode } = resolveConfig();
    expect([...all]).toEqual([['default', '']]);
    expect(games).toBeUndefined();
    expect(anyMode).toMatchObject({ players: 2, min: 2, timeout: 180, accept: undefined });
  });

  it('widens by steps, by a curve, or not at all', () => {
    const skill = (widening: Widening) => {
      const accepts = mode({ skill: widening }).skill!;
      return [0, 10, 29, 30, 45, 60, 999].map(accepts);
    };
    expect(skill(80)).toEqual([80, 80, 80, 80, 80, 80, 80]);
    expect(skill('any')).toEqual(Array(7).fill(Infinity));
    expect(
      skill({
        steps: [
          [0, 50],
          [30, 200],
          [60, 'any'],
        ],
      }),
    ).toEqual([50, 50, 50, 200, 200, Infinity, Infinity]);
    expect(
      skill({
        curve: [
          [0, 0],
          [30, 300],
          [60, 360],
        ],
      }),
    ).toEqual([0, 100, 290, 300, 330, 360, 360]);
  });

  it('fills in what follows from the rest', () => {
    expect(mode({ teams: [3, 3] })).toMatchObject({ players: 6, party: { max: 3 } });
    expect(mode({ teams: [2, 2], party: { together: 'match' } }).party.max).toBe(3);
    expect(mode({ players: 6, min: 3 })).toMatchObject({ min: 3, tooFew: { then: 'start' } });
    expect(mode({ players: 6, tooFew: 'bots' })).toMatchObject({ min: 1, tooFew: { after: 30 } });
    expect(mode({ skill: false }).skill).toBeUndefined();
    expect(mode({ preset: 'ranked', accept: false })).toMatchObject({
      accept: undefined,
      maxLatency: 200,
    });
  });

  it('accepts every preset as it is', () => {
    for (const preset of Object.keys(PRESETS) as (keyof typeof PRESETS)[])
      for (const extra of [{}, { players: 8 }, { teams: [2, 2] }])
        expect(problem({ preset, ...extra })).not.toThrow();
  });

  it('says what is wrong, all at once, with the options there are', () => {
    const bad = { players: 9, timeout: 1, skil: 3 };
    expect(problem(bad)).toThrow(/`skil` does not exist. Options here: .*skill/);
    expect(problem(bad)).toThrow(/`players` must be a whole number from 2 to 8/);
    expect(problem(bad)).toThrow(/`timeout`/);
    const cases: [object, RegExp][] = [
      [{ preset: 'hard' }, /`preset` must be one of: casual, ranked, small/],
      [{ teams: [2] }, /`teams` must list two sizes/],
      [{ teams: [2, 2], players: 5 }, /teams add up to 4/],
      [{ roles: { tank: 1 } }, /`roles` needs `teams`/],
      [{ teams: [2, 2], roles: { tank: 1 } }, /add up to the size of every team/],
      [{ players: 4, min: 1 }, /2 or more without bots/],
      [{ players: 4, min: 3, tooFew: 'wait' }, /has no effect/],
      [{ tooFew: { then: 'bots', afterr: 3 } }, /`tooFew`: `afterr` does not exist/],
      [{ skill: { steps: [[5, 10]] } }, /`skill` must be a number, 'any'/],
      [
        {
          latency: {
            curve: [
              [0, 10],
              [0, 20],
            ],
          },
        },
        /`latency`/,
      ],
      [{ regions: ['mars'] }, /regions: eu, us/],
      [{ rule: 'strict' }, /`rule` must be a function/],
      [{ backfill: true }, /a match that runs cannot take new players/],
      [{ rating: { start: 10, floor: 100 } }, /below `floor`/],
      [{ weights: { skill: -1 } }, /`weights`: `skill`/],
    ];
    for (const [options, message] of cases) expect(problem(options)).toThrow(message);
    expect(() => resolveConfig({ regions: { eu: 'http://x' }, interval: 1 })).toThrow(
      /interval.*\n?.*|region "eu"/s,
    );
    expect(() => resolveConfig([])).toThrow(/object/);
  });

  it('is typed', () => {
    const config = defineMatchmaker({
      games: { g: { duel: { rule: ({ score }) => score > -3 } } },
    });
    expect(resolveConfig(config).games!.get('g')!.get('duel')!.rule).toBeTypeOf('function');
    // @ts-expect-error: not an option
    defineMatchmaker({ games: { g: { duel: { playrs: 2 } } } });
  });
});

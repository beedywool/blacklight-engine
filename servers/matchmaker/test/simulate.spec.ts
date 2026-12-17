// The simulator, and what the presets promise, measured with it.
import { describe, expect, it } from 'vitest';
import { simulate, type MatchmakerConfig, type SimulateOptions } from '../src';

const config: MatchmakerConfig = {
  regions: { eu: 'ws://eu', us: 'ws://us' },
  games: {
    g: {
      casual: { preset: 'casual' },
      ranked: { preset: 'ranked' },
      small: { preset: 'small', players: 4 },
      teams: { preset: 'ranked', teams: [2, 2], accept: false },
      roles: { teams: [2, 2], roles: { tank: 1, healer: 1 }, tooFew: 'bots' },
      off: { skill: false, latency: 'any' },
    },
  },
};
const places = [
  { share: 0.6, latency: { eu: 25, us: 110 } },
  { share: 0.4, latency: { eu: 110, us: 25 } },
];
const run = (mode: string, options: SimulateOptions = {}) =>
  simulate(config, { mode, places, perMinute: 12, minutes: 60, ...options });

describe('simulate', () => {
  it('gives the same report for the same seed, another for another', () => {
    expect(run('casual')).toEqual(run('casual'));
    expect(run('casual', { seed: 2 })).not.toEqual(run('casual'));
  });

  it('accounts for every party', () => {
    const report = run('ranked', { leave: 0.2 });
    const { parties, matched, unmatched, left, waiting } = report;
    expect(matched + unmatched + left + waiting).toBe(parties);
    expect(parties).toBeGreaterThan(600);
    expect(left).toBeGreaterThan(80);
    expect(report.failed).toBeGreaterThan(50);
    expect(report.matches * 2).toBe(matched);
  });

  it('shows what the presets trade: waiting for a fair match', () => {
    const casual = run('casual');
    const ranked = run('ranked');
    expect(casual.wait.median).toBeLessThan(ranked.wait.median);
    expect(casual.unmatched).toBe(0);
    expect(casual.wait.p90).toBeLessThan(60);
    expect(ranked.skillGap.p90).toBeLessThan(casual.skillGap.p90);
    expect(ranked.skillGap.max).toBeLessThanOrEqual(400);
    expect(ranked.latency.max).toBeLessThanOrEqual(150);
  });

  it('leaves nobody alone in a small game with bots', () => {
    const report = run('small', { perMinute: 0.5, minutes: 300 });
    expect(report.unmatched).toBe(0);
    expect(report.wait.max).toBeLessThanOrEqual(31);
    expect(report.bots).toBeGreaterThan(100);
  });

  it('runs teams, parties, roles and a custom rule', () => {
    const teams = run('teams', { parties: { 1: 0.7, 2: 0.3 }, perMinute: 30 });
    expect(teams.players).toBe(4);
    expect(teams.balance.max).toBeLessThanOrEqual(150);
    expect(teams.matched / teams.parties).toBeGreaterThan(0.8);
    const roles = run('roles', { roles: { tank: 0.2, healer: 0.8 } });
    expect(roles.unmatched).toBe(0);
    expect(roles.bots).toBeGreaterThan(0);
    const own = simulate(
      {
        games: {
          g: {
            m: { rule: ({ parties: [a, b] }) => a!.attributes.pad === b!.attributes.pad },
          },
        },
      },
      { attributes: (random) => ({ pad: random() < 0.5 }), minutes: 30 },
    );
    expect(own.matches).toBeGreaterThan(50);
    // Thousands of simulated matches: slow on a busy machine.
  }, 30_000);

  it('runs without a configuration, and says why players are refused', () => {
    expect(simulate().matched).toBeGreaterThan(400);
    expect(() => run('ranked', { places: [{ share: 1, latency: { eu: 900 } }] })).toThrow(
      /refused: Every region.*200 ms/,
    );
  });

  it('ignores skill and distance when told to', () => {
    const off = run('off');
    expect(off.wait.median).toBeLessThanOrEqual(run('casual').wait.median);
    expect(off.skillGap.p90).toBeGreaterThan(400);
  });
});

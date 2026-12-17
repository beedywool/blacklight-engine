import type { ModeConfig } from './config';

/** Names of the {@link PRESETS}. */
export type PresetName = 'casual' | 'ranked' | 'small';

/**
 * Sets of options to start from, with `preset` in a mode: `casual` finds a match quickly, `ranked`
 * finds a fair one, `small` is for a game with few players and fills the seats with bots.
 *
 * @example
 * ```ts
 * const duel: ModeConfig = { preset: 'ranked', timeout: 600 };
 * ```
 */
export const PRESETS: { readonly [name in PresetName]: ModeConfig } = {
  casual: {
    skill: {
      curve: [
        [0, 250],
        [20, 800],
        [30, 'any'],
      ],
    },
    latency: {
      curve: [
        [0, 80],
        [20, 150],
        [40, 'any'],
      ],
    },
    tooFew: { then: 'start', after: 25 },
    timeout: 120,
    weights: { skill: 0.5, wait: 1 },
  },
  ranked: {
    skill: {
      curve: [
        [0, 50],
        [60, 200],
        [180, 400],
      ],
    },
    latency: {
      curve: [
        [0, 50],
        [60, 100],
        [120, 150],
      ],
    },
    maxLatency: 200,
    balance: {
      curve: [
        [0, 50],
        [120, 150],
      ],
    },
    party: {
      difference: {
        steps: [
          [0, 0],
          [60, 1],
          [120, 'any'],
        ],
      },
    },
    weights: { skill: 2, balance: 2 },
    recent: { opponents: 'avoid', minutes: 15 },
    accept: 15,
    penalty: { seconds: 30, times: 2, max: 900, forget: 3600 },
    rating: { placement: { matches: 10, change: 64 } },
    timeout: 300,
  },
  small: {
    skill: {
      curve: [
        [0, 400],
        [10, 'any'],
      ],
    },
    latency: {
      curve: [
        [0, 150],
        [10, 'any'],
      ],
    },
    tooFew: { then: 'bots', after: 30 },
    timeout: 300,
  },
};

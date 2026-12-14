import { describe, expect, it, vi } from 'vitest';

vi.mock('vscode', () => ({}));
const { byType, categories, matches, showTime, showValue } = await import('../../src/live');

const coin = (id: number, tags: string[] = []) => ({
  id,
  type: 'Coin',
  scene: 'arena',
  x: 1,
  y: 2,
  tags,
});

describe('Live Objects', () => {
  it('groups objects by type, types by name and instances by id', () => {
    const hero = { ...coin(1), type: 'Hero' };
    expect(byType([coin(4), hero, coin(2)])).toEqual([
      ['Coin', [coin(2), coin(4)]],
      ['Hero', [hero]],
    ]);
  });

  it('puts the properties of an object in groups, flags apart from values', () => {
    const groups = categories(
      {
        core: { x: 60, y: 100, zIndex: 0, vx: 0, vy: -3, visible: true, alpha: 1, tags: ['a'] },
        data: { hp: 3, name: 'Hero', invincible: false },
        state: {},
        behaviors: [{ enabled: true, data: { speed: 90 } }],
        behaviorNames: ['platformer'],
        animation: { name: 'idle', index: 2 },
      },
      'world',
    );
    expect(groups.map((g) => [g.label, g.rows.map((r) => r.path)])).toEqual([
      ['Position', ['core.x', 'core.y', 'core.zIndex', 'layer']],
      ['Movement', ['core.vx', 'core.vy']],
      ['Display', ['core.visible', 'core.alpha']],
      ['Values', ['hp', 'name']],
      ['Flags', ['invincible']],
      ['platformer', ['behaviors.0.speed']],
      ['Animation', ['animation.name', 'animation.index']],
      ['Tags', ['core.tags']],
    ]);
    expect(groups[5]!.enabled).toEqual({ path: 'behaviors.0.enabled', value: true });
    expect(groups[0]!.rows[3]!.readonly).toBe(true);
    expect(groups[6]!.rows.every((r) => r.readonly)).toBe(true);
  });

  it('names behaviors by position when the game does not send their names', () => {
    const groups = categories({
      core: {},
      data: {},
      state: {},
      behaviors: [{ enabled: false, data: {} }],
    });
    expect(groups.map((g) => g.label)).toEqual(['Behavior 1']);
  });

  it('filters by type, tag or id, and formats values and time', () => {
    expect(matches(coin(12, ['gold']), 'coin gold')).toBe(true);
    expect(matches(coin(12), '#12')).toBe(true);
    expect(matches(coin(12), 'hero')).toBe(false);
    expect(showValue(1.23456)).toBe('1.23');
    expect(showValue({ $ref: 3 })).toBe('→ #3');
    expect(showTime(74_350)).toBe('1:14.3');
  });
});

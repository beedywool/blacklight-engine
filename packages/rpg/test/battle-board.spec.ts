// BTL-07, the rules half: the same core with a board.
import { describe, expect, it } from 'vitest';
import type { Cell } from '@blacklight/core';
import { Battle, boardFromTilemap, createBattle, type BattleOptions } from '../src/battle/index';
import { fighter, rpg } from './battle-data';

/** `.` plain, `f` forest, `s` spring, `#` wall. */
function board(...rows: string[]) {
  const tiles = [...rows.join('')].map((c) => '.fs#'.indexOf(c));
  return boardFromTilemap(
    { columns: rows[0]!.length, rows: rows.length, tiles },
    { 1: 'forest', 2: 'spring', 3: 'wall' },
    'plain',
  );
}
const at = (column: number, row: number): Cell => ({ column, row });
const start = (map: string[], options: Partial<BattleOptions> = {}) =>
  createBattle(rpg, {
    seed: 1,
    board: board(...map),
    party: [fighter('ana', {}, { cell: at(0, 0) }), fighter('bo', {}, { cell: at(0, 1) })],
    enemies: [fighter('rat', {}, { cell: at(5, 0) })],
    rules: { variance: 0 },
    ...options,
  });
const cells = (list: Cell[]) => list.map((c) => `${c.column},${c.row}`).sort();

describe('battle on a board', () => {
  it('walks by terrain cost, through allies, around walls and enemies', () => {
    const battle = start(['.f....', '.#....', '......'], {
      enemies: [fighter('rat', {}, { cell: at(2, 2) })],
      party: [
        fighter('ana', { move: 3 }, { cell: at(0, 0) }),
        fighter('bo', {}, { cell: at(0, 1) }),
      ],
    });
    expect(cells(battle.moveRange('ana'))).toEqual(['0,0', '0,2', '1,0', '1,2', '2,0']);
    expect(battle.path('ana', at(1, 2))).toEqual([at(0, 1), at(0, 2), at(1, 2)]);
    expect(battle.check({ type: 'move', unit: 'ana', to: at(0, 1) })!.code).toBe('unreachable');
    battle.act({ type: 'move', unit: 'ana', to: at(2, 0) });
    expect(battle.check({ type: 'move', unit: 'ana', to: at(0, 0) })!.code).toBe('already-moved');
    expect(battle.next).toEqual({ type: 'phase', side: 'party', units: ['ana', 'bo'] });
  });

  it('phases: units act in any order, then the other side', () => {
    const battle = start(['......', '......']);
    battle.act({ type: 'wait', unit: 'bo' });
    expect(battle.check({ type: 'wait', unit: 'bo' })!.code).toBe('not-its-turn');
    expect(battle.check({ type: 'wait', unit: 'rat' })!.code).toBe('not-its-turn');
    const events = battle.act({ type: 'end-phase', side: 'party' });
    expect(events).toEqual([{ type: 'phase', side: 'enemies' }]);
    battle.auto();
    expect(battle.state.round).toBe(2);
    expect(battle.next).toMatchObject({ side: 'party', units: ['ana', 'bo'] });
  });

  it('checks ranges, minimum ranges and blasts', () => {
    const battle = start(['......', '......', '......'], {
      enemies: [
        fighter('rat', {}, { cell: at(2, 0) }),
        fighter('owl', {}, { cell: at(2, 1) }),
        fighter('elk', {}, { cell: at(5, 2) }),
      ],
    });
    expect(battle.check({ type: 'attack', unit: 'ana', target: 'rat' })!.code).toBe('out-of-range');
    expect(battle.targets('ana', { type: 'attack' }, at(1, 0))).toEqual(['rat']);
    expect(battle.targets('ana', { type: 'skill', skill: 'shot' })).toEqual(['rat', 'owl']);
    expect(battle.targets('ana', { type: 'skill', skill: 'shot' }, at(1, 0))).toEqual(['owl']);
    expect(battle.affected('ana', { type: 'skill', skill: 'blast' }, 'rat')).toEqual([
      'rat',
      'owl',
    ]);
    expect(battle.affected('ana', { type: 'skill', skill: 'gale' })).toEqual(['rat', 'owl']);
    expect(cells(battle.rangeCells('ana', { type: 'attack' }))).toEqual(['0,1', '1,0']);
    const blast = battle.act({ type: 'skill', unit: 'ana', skill: 'blast', target: 'rat' });
    expect(blast.filter((e) => e.type === 'damage')).toHaveLength(2);
  });

  it('terrain protects, heals and shows in the forecast', () => {
    const battle = start(['.fs...'], {
      party: [fighter('ana', {}, { cell: at(0, 0) }), fighter('bo', {}, { cell: at(5, 0) })],
      enemies: [
        fighter('rat', {}, { cell: at(1, 0) }),
        fighter('owl', {}, { cell: at(2, 0), hp: 50 }),
      ],
    });
    expect(battle.forecast('ana', { type: 'attack' }, 'rat')).toMatchObject({ hit: 90, min: 7 });
    const events = battle.act({ type: 'end-phase', side: 'party' });
    expect(events).toContainEqual({
      type: 'heal',
      unit: 'owl',
      resource: 'hp',
      amount: 10,
      value: 60,
    });
  });

  it('enemies walk to a place they can hit from, keep their distance, or approach', () => {
    const archer = fighter('rat', { move: 3 }, { cell: at(5, 0), ai: [{ skill: 'shot' }] });
    const battle = start(['......', '......'], { enemies: [archer] });
    battle.act({ type: 'end-phase', side: 'party' });
    const events = battle.auto();
    expect(events.find((e) => e.type === 'action')).toBeDefined();
    const { cell } = battle.unit('rat');
    const target = events.find((e) => e.type === 'damage')!.unit;
    const foe = battle.unit(target).cell!;
    expect(Math.abs(cell!.column - foe.column) + Math.abs(cell!.row - foe.row)).toBe(3);

    const far = start(['..........'], {
      party: [fighter('ana', {}, { cell: at(0, 0) })],
      enemies: [fighter('rat', { move: 2 }, { cell: at(9, 0), ai: [{}] })],
    });
    far.act({ type: 'end-phase', side: 'party' });
    far.auto();
    expect(far.unit('rat').cell).toEqual(at(7, 0));
  });

  it('keeps a unit in place under `move` blocks, and brings the fallen back on a free cell', () => {
    const battle = start(['......', '......'], {
      party: [
        fighter('ana', {}, { cell: at(0, 0), statuses: [{ status: 'root', turns: 2 }] }),
        fighter('bo', {}, { cell: at(1, 0), hp: 0 }),
        fighter('cy', {}, { cell: at(2, 0) }),
      ],
      items: { feather: 1 },
    });
    expect(battle.check({ type: 'move', unit: 'ana', to: at(0, 1) })!.code).toBe('blocked');
    battle.act({ type: 'move', unit: 'cy', to: at(1, 0) });
    battle.act({ type: 'item', unit: 'cy', item: 'feather', target: 'bo' });
    expect(battle.unit('bo')).toMatchObject({ hp: 50, cell: at(2, 0) });
  });

  it('speed order works on a board, and a whole tactics battle replays', () => {
    const table = [{ skill: 'shot' as const }, { weight: 2 }];
    for (const order of ['speed', 'gauge', 'phases'] as const) {
      const battle = start(['..f...', '.#..s.', '..f...'], {
        order,
        rules: undefined,
        party: [
          fighter('ana', {}, { cell: at(0, 0), ai: table }),
          fighter('bo', {}, { cell: at(0, 1) }),
        ],
        enemies: [
          fighter('rat', { speed: 11 }, { cell: at(5, 0), ai: table }),
          fighter('owl', {}, { cell: at(5, 2), ai: table }),
        ],
      });
      while (battle.next) battle.auto();
      expect(battle.result!.outcome).not.toBe('draw');
      expect(JSON.stringify(Battle.replay(rpg, battle.log).state)).toBe(
        JSON.stringify(battle.state),
      );
    }
  });

  it('cliffs stop a walk: cells raised by more than half a cell', () => {
    const tiles = [1, 1, 1, 1, 1, 1, 1, 1];
    const make = (heights: number[]) =>
      createBattle(rpg, {
        seed: 1,
        board: boardFromTilemap(
          { columns: 4, rows: 2, tiles, heights, cellHeight: 32 },
          {},
          'plain',
        ),
        party: [fighter('ana', { move: 9 }, { cell: { column: 0, row: 0 } })],
        enemies: [fighter('rat', {}, { cell: { column: 3, row: 1 } })],
      });
    expect(make([0, 16, 32, 32, 0, 0, 0, 0]).moveRange('ana')).toHaveLength(7);
    const cliff = make([0, 40, 40, 40, 0, 40, 40, 40]);
    expect(cliff.moveRange('ana').map(({ column }) => column)).toEqual([0, 0]);
    expect(JSON.parse(JSON.stringify(cliff.setup)).board.maxStep).toBe(16);
  });

  it('reports a board that cannot be played', () => {
    expect(() => start(['#.....', '......'])).toThrow(/"ana" cannot stand on column 0, row 0/);
    expect(() => start(['......'])).toThrow(/needs a `cell` inside/);
  });
});

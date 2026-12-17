// The battles compared between JavaScript engines: V8 (Node, Chromium) and JavaScriptCore (WebKit,
// Bun). Used by packages/rpg/test/recorded.spec.ts, e2e/rpg-battle.spec.ts and scripts/replay.ts.
import { Battle, createBattle, type BattleLog } from '@blacklight/rpg/battle';
import { member, rpg } from './data';
import recorded from './recorded.json';

/** Checksum after every action of the battle recorded in `recorded.json`. */
export function replayRecorded(): number[] {
  const checksums: number[] = [];
  Battle.replay(rpg, recorded.log as unknown as BattleLog, {
    onAction: (battle) => checksums.push(battle.checksum()),
  });
  return checksums;
}

/** 60 battles played by the machine, in every order, and their last checksums. */
export function playMany(): number[] {
  const checksums: number[] = [];
  const open = Array.from({ length: 48 }, (_, i) => (i % 7 === 3 ? 'forest' : 'plain'));
  for (let seed = 0; seed < 15; seed++)
    for (const order of ['speed', 'gauge', 'rounds', 'phases'] as const) {
      const board = order === 'phases' ? { columns: 8, rows: 6, terrain: open } : undefined;
      const at = (column: number, row: number) => (board ? { cell: { column, row } } : {});
      const battle = createBattle(rpg, {
        seed,
        order,
        board,
        oneMore: order !== 'rounds' && seed % 2 === 0,
        party: [
          {
            ...member('noor'),
            ...at(0, 1),
            ai: [{ skill: 'gale', weight: 1 }, { action: 'attack' }],
          },
          { ...member('tam'), ...at(0, 3) },
          { ...member('ilse'), ...at(1, 5), ai: [{ skill: 'mend', when: { allyBelow: 50 } }] },
        ],
        enemies: [
          { enemy: 'moth', ...at(7, 1) },
          { enemy: 'moth', ...at(7, 3) },
          { enemy: 'golem', ...at(6, 4) },
        ],
      });
      while (!battle.result) battle.auto();
      checksums.push(battle.checksum());
    }
  return checksums;
}

/** What each engine prints. */
export const replayResult = () => ({ recorded: replayRecorded(), many: playMany() });

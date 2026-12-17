// BTL-01: a battle recorded once must replay to the same states for good. The same log runs in
// browsers in e2e/rpg-battle.spec.ts (V8 against JavaScriptCore). After a deliberate change of the
// rules, record it again: RECORD=1 pnpm vitest run --project rpg recorded
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createBattle } from '../src/battle/index';
import { member, rpg } from '../../../e2e/fixtures/rpg-battle/data';
import { playMany, replayRecorded } from '../../../e2e/fixtures/rpg-battle/replay';
import recorded from '../../../e2e/fixtures/rpg-battle/recorded.json';

if (process.env.RECORD) {
  const battle = createBattle(rpg, {
    seed: 'recorded',
    order: 'gauge',
    oneMore: true,
    party: [
      member('noor'),
      member('tam'),
      { ...member('ilse'), ai: [{ skill: 'mend', when: { allyBelow: 60 } }, { skill: 'venom' }] },
    ],
    enemies: ['moth', 'golem', 'golem', 'moth'],
    items: { potion: 3 },
  });
  const checksums: number[] = [];
  for (let turn = 0; !battle.result; turn++) {
    const { next } = battle;
    const unit = next!.units[0]!;
    const target =
      battle.targets(unit, { type: 'attack' })[turn % 2] ??
      battle.targets(unit, { type: 'attack' })[0]!;
    const wanted = [
      { type: 'skill', unit, skill: 'gale' },
      { type: 'skill', unit, skill: 'ember', target },
      { type: 'item', unit, item: 'potion', target: unit },
      { type: 'guard', unit },
      { type: 'attack', unit, target },
    ] as const;
    const choice = wanted[turn % 5]!;
    if (battle.unit(unit).ai) battle.auto();
    else battle.act(battle.check(choice) ? wanted[4]! : choice);
    checksums.push(battle.checksum());
  }
  const file = resolve(import.meta.dirname, '../../../e2e/fixtures/rpg-battle/recorded.json');
  writeFileSync(file, `${JSON.stringify({ log: battle.log, checksums })}\n`);
}

describe('recorded battle', () => {
  it.skipIf(process.env.RECORD)('replays to the same state after every action', () => {
    expect(recorded.checksums.length).toBeGreaterThan(15);
    expect(replayRecorded()).toEqual(recorded.checksums);
  });

  it('60 battles give the same end twice', () => {
    const first = playMany();
    expect(playMany()).toEqual(first);
    expect(new Set(first).size).toBe(first.length);
  });
});

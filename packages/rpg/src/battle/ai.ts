// @blacklight-deterministic
import type { Cell, Random } from '@blacklight/core';
import type { AiRule } from '../model/index';
import type { Battle } from './battle';
import { needsTarget } from './battle';
import { cellDistance, cellIndex, reach } from './board';
import type { BattleCommand, BattleUnit, UnitAction } from './types';

/** Table of units without one: a player's unit that plays by itself. */
const ATTACK_ONLY: AiRule[] = [{ action: 'attack' }];

/** A way to use a command: where to stand, whom to aim at. */
interface Option {
  cell: Cell | null;
  target: string | undefined;
}

/** What a unit without a player does: one action, or a walk and an action. */
export function decide(battle: Battle, unit: BattleUnit, random: Random): UnitAction[] {
  if (typeof unit.ai === 'string') {
    const play = battle.rules.ai?.[unit.ai];
    if (!play)
      throw new Error(
        `${unit.name} uses the AI "${unit.ai}", which is not in the battle's rules. Pass it in \`rules: { ai: { '${unit.ai}': … } }\`. Known: ${Object.keys(battle.rules.ai ?? {}).join(', ') || 'none'}.`,
      );
    return [play({ battle, unit, random })].flat();
  }
  const rules = (unit.ai ?? ATTACK_ONLY).filter((rule) => holds(battle, unit, rule));
  const plans = rules
    .map((rule) => ({ rule, options: optionsOf(battle, unit, rule) }))
    .filter(({ options, rule }) => options.length > 0 && (rule.weight ?? 1) > 0);
  if (plans.length === 0) return approach(battle, unit);
  const { rule, options } = weighted(plans, random);
  const command = commandOf(rule);
  if (!command) return [{ type: rule.action as 'guard' | 'flee', unit: unit.id }];
  const option = pickOption(battle, rule, command, unit, options, random);
  const action: UnitAction = {
    ...command,
    unit: unit.id,
    ...(option.target === undefined ? {} : { target: option.target }),
  };
  return option.cell ? [{ type: 'move', unit: unit.id, to: option.cell }, action] : [action];
}

function commandOf(rule: AiRule): BattleCommand | undefined {
  if (rule.skill) return { type: 'skill', skill: rule.skill };
  return (rule.action ?? 'attack') === 'attack' ? { type: 'attack' } : undefined;
}

function percent(battle: Battle, unit: BattleUnit): number {
  return (unit.hp * 100) / battle.stats(unit.id).maxHp;
}

function holds(battle: Battle, unit: BattleUnit, rule: AiRule): boolean {
  const when = rule.when ?? {};
  const allies = battle.units(unit.side);
  if (when.hpBelow !== undefined && percent(battle, unit) > when.hpBelow) return false;
  if (when.hpAbove !== undefined && percent(battle, unit) <= when.hpAbove) return false;
  if (when.fromTurn !== undefined && unit.turns < when.fromTurn) return false;
  if (when.everyTurns !== undefined && unit.turns % when.everyTurns !== 0) return false;
  if (when.alone && allies.length > 1) return false;
  if (when.allyBelow !== undefined && !allies.some((a) => percent(battle, a) <= when.allyBelow!))
    return false;
  if (
    when.allyFallen &&
    !battle.state.units.some((u) => u.side === unit.side && u.hp <= 0 && !u.fled)
  )
    return false;
  return true;
}

/** Every way to use a rule now; empty when it cannot be used. */
function optionsOf(battle: Battle, unit: BattleUnit, rule: AiRule): Option[] {
  const command = commandOf(rule);
  if (!command) {
    const can = rule.action !== 'flee' || battle.setup.flee;
    return can ? [{ cell: null, target: undefined }] : [];
  }
  if (battle.checkCommand(unit.id, command)) return [];
  const use = battle.definitionOf(unit.id, command)!;
  const without = rule.when?.targetWithout;
  const fits = (id: string) =>
    without === undefined || !battle.unit(id).statuses.some((s) => s.status === without);
  const from = (cell: Cell | null): Option[] => {
    const at = cell ?? undefined;
    if (needsTarget(use))
      return battle
        .targets(unit.id, command, at)
        .filter(fits)
        .map((target) => ({ cell, target }));
    return battle.affected(unit.id, command, undefined, at).some(fits)
      ? [{ cell, target: undefined }]
      : [];
  };
  if (!battle.setup.board) return from(null);
  const here = unit.cell!;
  return battle
    .moveRange(unit.id)
    .flatMap((cell) =>
      from(
        cell.column === here.column && cell.row === here.row
          ? null
          : { column: cell.column, row: cell.row },
      ),
    );
}

function weighted<T extends { rule: AiRule }>(plans: T[], random: Random): T {
  const total = plans.reduce((sum, p) => sum + (p.rule.weight ?? 1), 0);
  let roll = random.next() * total;
  for (const plan of plans) {
    roll -= plan.rule.weight ?? 1;
    if (roll < 0) return plan;
  }
  return plans.at(-1)!;
}

function pickOption(
  battle: Battle,
  rule: AiRule,
  command: BattleCommand,
  unit: BattleUnit,
  options: Option[],
  random: Random,
): Option {
  const targets = [...new Set(options.map((o) => o.target))];
  const target = pickTarget(battle, rule, command, unit, targets, random);
  const places = options.filter((o) => o.target === target);
  return best(places, (o) => placeScore(battle, unit, o));
}

/** Good ground first, then as far from the target as the range allows, then the shortest walk. */
function placeScore(battle: Battle, unit: BattleUnit, option: Option): number {
  const { board } = battle.setup;
  if (!board) return 0;
  const cell = option.cell ?? unit.cell!;
  const terrain = battle.data.terrains[board.terrain[cellIndex(board, cell)]!];
  const ground = (terrain?.defense ?? 0) + (terrain?.evasion ?? 0) + (terrain?.heal ?? 0);
  const target = option.target === undefined ? undefined : battle.unit(option.target).cell;
  const far = target ? cellDistance(cell, target) : 0;
  return ground * 1000 + far * 100 - cellDistance(cell, unit.cell!);
}

function pickTarget(
  battle: Battle,
  rule: AiRule,
  command: BattleCommand,
  unit: BattleUnit,
  targets: (string | undefined)[],
  random: Random,
): string | undefined {
  if (targets.length === 1) return targets[0];
  const ids = targets as string[];
  switch (rule.prefer ?? 'random') {
    case 'weakest':
      return best(ids, (id) => -battle.unit(id).hp);
    case 'strongest':
      return best(ids, (id) => battle.stats(id).attack ?? 0);
    case 'exposed': {
      const weak = ids.filter((id) => battle.forecast(unit.id, command, id)?.affinity === 'weak');
      return random.pick(weak.length > 0 ? weak : ids);
    }
    default:
      return random.pick(ids);
  }
}

/** The item with the highest score, the first one when equal. */
function best<T>(items: readonly T[], score: (item: T) => number): T {
  let found = items[0] as T;
  let top = score(found);
  for (const item of items.slice(1)) {
    const value = score(item);
    if (value > top) [found, top] = [item, value];
  }
  return found;
}

/** Nothing can be used from here: walk towards the nearest opponent, or guard. */
function approach(battle: Battle, unit: BattleUnit): UnitAction[] {
  const { board } = battle.setup;
  if (!board) return [{ type: 'guard', unit: unit.id }];
  const foes = battle.units(unit.side === 'party' ? 'enemies' : 'party').map((u) => u.cell!);
  const ways = foes.map(
    (foe) =>
      new Map(reach(board, battle.data, foe, Infinity).map((c) => [cellIndex(board, c), c.cost])),
  );
  const away = (cell: Cell) =>
    Math.min(...ways.map((way) => way.get(cellIndex(board, cell)) ?? Infinity));
  const goal = best(battle.moveRange(unit.id), (cell) => -away(cell));
  const here = unit.cell!;
  return away(goal) < away(here)
    ? [
        { type: 'move', unit: unit.id, to: { column: goal.column, row: goal.row } },
        { type: 'wait', unit: unit.id },
      ]
    : [{ type: 'wait', unit: unit.id }];
}

import type { BattleCommand } from '../../battle/index';

/** What the command menu gives: a command to aim, or an action that needs no target. */
export type MenuPick = BattleCommand | { type: 'guard' | 'flee' | 'wait' };
/** Lists of the command menu. */
export type MenuPage = 'root' | 'skills' | 'items';

export function isCommand(pick: MenuPick): pick is BattleCommand {
  return pick.type === 'attack' || pick.type === 'skill' || pick.type === 'item';
}

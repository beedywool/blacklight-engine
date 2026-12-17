import type { Battle } from './battle';
import type { BattleAction, BattleEvent, BattleSide } from './types';

/** One action of a battle and what it caused. */
export interface BattleStep {
  /** The action played. */
  action: BattleAction;
  /** What happened, in order. */
  events: BattleEvent[];
}

/**
 * Where a view gets its turns from: the machine itself ({@link LocalController}) or another player
 * (`Duel` of `@blacklight/rpg/online`). A view asks the player while {@link waiting} lists units,
 * and shows {@link next} otherwise.
 */
export interface BattleController {
  /** The battle. It can be ahead of what the view shows. */
  readonly battle: Battle;
  /** The side played on this machine, `null` for a spectator. */
  readonly side: BattleSide | null;
  /** Units this machine's player decides for now; empty when it is somebody else's turn. */
  waiting(): string[];
  /** Gives the player's decision: one action, or a walk and an action. */
  choose(actions: BattleAction[]): void;
  /** Milliseconds left to decide, when there is a limit; `undefined` otherwise. */
  readonly timeLeft?: number | undefined;
  /** What happens next; an empty list once the battle is over. */
  next(): Promise<BattleStep[]>;
}

/** Units of a side that a player must decide for now. */
export function undecided(battle: Battle, side: BattleSide | null): string[] {
  const { next } = battle;
  if (!next || next.type === 'resolve' || !side) return [];
  return next.units.filter((id) => {
    const unit = battle.unit(id);
    return unit.side === side && unit.ai === null;
  });
}

/**
 * Plays a battle on this machine: the player decides for the units of one side without an AI, the
 * others play by themselves.
 *
 * @example
 * ```ts
 * const controller = new LocalController(battle);
 * while (!battle.result) {
 *   const [unit] = controller.waiting();
 *   if (unit) controller.choose([await askPlayer(unit)]);
 *   for (const step of await controller.next()) await show(step.events);
 * }
 * ```
 */
export class LocalController implements BattleController {
  private chosen: BattleAction[] = [];

  constructor(
    /** The battle. */
    readonly battle: Battle,
    /** The player's side. */
    readonly side: BattleSide = 'party',
  ) {}

  /** Units waiting for the player. */
  waiting(): string[] {
    return this.chosen.length > 0 ? [] : undecided(this.battle, this.side);
  }

  /** Keeps the decision for the next {@link next}. */
  choose(actions: BattleAction[]): void {
    this.chosen = [...actions];
  }

  /** Plays the decision, or one step of the others. */
  async next(): Promise<BattleStep[]> {
    const { battle } = this;
    if (battle.result) return [];
    const actions = this.chosen;
    this.chosen = [];
    if (actions.length > 0)
      return actions.map((action) => ({ action, events: battle.act(action) }));
    if (this.waiting().length > 0)
      throw new Error('The player has not decided: call choose() before next().');
    return [autoStep(battle)];
  }
}

/** Plays one step without a player, skipping the units a player decides for. */
export function autoStep(battle: Battle): BattleStep {
  const next = battle.next!;
  const unit = next.units.find((id) => battle.unit(id).ai !== null) ?? next.units[0]!;
  const action: BattleAction =
    next.type === 'resolve' ? { type: 'resolve' } : { type: 'auto', unit };
  return { action, events: battle.act(action) };
}

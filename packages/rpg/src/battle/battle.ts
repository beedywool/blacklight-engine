// @blacklight-deterministic
import { Random, type Cell } from '@blacklight/core';
import {
  applyModifiers,
  type Affinity,
  type DamageEffect,
  type Effect,
  type SkillDefinition,
  type StatModifiers,
  type Stats,
  type StatusName,
  type UseDefinition,
} from '../model/index';
import type { RpgData } from '../model/index';
import { decide } from './ai';
import { cellDistance, cellIndex, inRange, reach, route, type ReachedCell } from './board';
import { hashJson } from './checksum';
import { BASIC_ATTACK, defaultDamage, type BattleRules } from './rules';
import type {
  BattleAction,
  BattleCommand,
  BattleEvent,
  BattleLog,
  BattleResult,
  BattleSetup,
  BattleSide,
  BattleState,
  BattleTurn,
  BattleUnit,
  BattleUnitSetup,
  Refusal,
  RefusalCode,
  UnitAction,
} from './types';

/** Gauge needed to act. */
const FULL = 1000;
/** Units put back in the queue when a round is only stuns; the limit keeps a bad setup finite. */
const MAX_IDLE_TURNS = 10_000;

/**
 * Thrown by {@link Battle.act} for an action the rules refuse; `refusal.code` says why. Call
 * {@link Battle.check} first to avoid it.
 *
 * @example
 * ```ts
 * try {
 *   battle.act(action);
 * } catch (error) {
 *   if (error instanceof BattleError) showMessage(error.refusal.message);
 *   else throw error;
 * }
 * ```
 */
export class BattleError extends Error {
  constructor(
    /** Why the action was refused. */
    readonly refusal: Refusal,
  ) {
    super(refusal.message);
    this.name = 'BattleError';
  }
}

/** What an attack on one target would do, before any roll. */
export interface Forecast {
  /** Percent chance to hit. */
  hit: number;
  /** Least damage, all hits landing. */
  min: number;
  /** Most damage without a critical hit, all hits landing. */
  max: number;
  /** Percent chance of a critical hit. */
  critical: number;
  /** Affinity of the target to the element. */
  affinity: Affinity | null;
}

const refuse = (code: RefusalCode, message: string): Refusal => ({ code, message });
const other = (side: BattleSide): BattleSide => (side === 'party' ? 'enemies' : 'party');
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
/** A percentage of `total`, at least 1 point either way unless `percent` is 0. */
const share = (total: number, percent: number) =>
  Math.sign(percent) * Math.max(percent ? 1 : 0, Math.floor((total * Math.abs(percent)) / 100));
const standing = (unit: BattleUnit) => unit.hp > 0 && !unit.fled;

/**
 * A turn-based battle without pictures or clock: plain data, one action at a time. The same setup
 * and the same actions give the same state, byte for byte, on every machine; views, replays and
 * online duels all rely on it. Make one with `createBattle`.
 *
 * @example
 * ```ts
 * const battle = createBattle(rpg, { seed: 1, party, enemies: ['moth'] });
 * while (battle.next) {
 *   const unit = battle.next.units[0];
 *   const events = battle.unit(unit).ai
 *     ? battle.auto()
 *     : battle.act({ type: 'attack', unit, target: battle.targets(unit, { type: 'attack' })[0] });
 *   console.log(events);
 * }
 * console.log(battle.result.outcome); // 'won'
 * ```
 */
export class Battle {
  /** The whole state, plain JSON. Read it; change it only through {@link act}. */
  state: BattleState;
  private readonly actions: BattleAction[] = [];
  private readonly random = new Random(0);
  private events: BattleEvent[] = [];

  /** @internal Use `createBattle`, {@link Battle.replay} or {@link Battle.resume}. */
  constructor(
    /** Definitions of the game. */
    readonly data: RpgData,
    /** The battle before its first turn. */
    readonly setup: BattleSetup,
    /** Formulas and AI functions. */
    readonly rules: BattleRules = {},
  ) {
    const random = new Random(setup.seed);
    this.state = {
      random: random.state,
      round: 0,
      units: [
        ...setup.party.map((unit) => this.makeUnit(unit, 'party')),
        ...setup.enemies.map((unit) => this.makeUnit(unit, 'enemies')),
      ],
      items: { party: { ...setup.items.party }, enemies: { ...setup.items.enemies } },
      active: null,
      queue: [],
      commands: [],
      phase: null,
      turnsInRound: 0,
      fleeAttempts: 0,
      result: null,
    };
    this.run(() => {
      this.checkEnd();
      this.startRound();
      this.advance();
    });
    this.opening = this.events;
    this.events = [];
  }

  /** What happened before the first action: the first round, turn or phase. */
  readonly opening: readonly BattleEvent[];

  private makeUnit(setup: BattleUnitSetup, side: BattleSide): BattleUnit {
    const { maxHp, maxMp = 0 } = setup.stats;
    return {
      id: setup.id,
      name: setup.name,
      side,
      actor: setup.actor ?? null,
      level: setup.level ?? 1,
      base: { ...setup.stats },
      hp: clamp(Math.floor(setup.hp ?? maxHp), 0, maxHp),
      mp: clamp(Math.floor(setup.mp ?? maxMp), 0, maxMp),
      skills: [...(setup.skills ?? [])],
      attack: setup.attack ?? null,
      affinities: { ...setup.affinities },
      immunities: [...(setup.immunities ?? [])],
      statuses: (setup.statuses ?? []).map((s) => ({ ...s })),
      ai: setup.ai ?? null,
      guarding: false,
      down: false,
      fled: false,
      turns: 0,
      cooldowns: {},
      gauge: 0,
      moved: false,
      acted: false,
      cell: setup.cell ? { column: setup.cell.column, row: setup.cell.row } : null,
    };
  }

  // Reading

  /** How the battle ended, `null` while it goes on. */
  get result(): BattleResult | null {
    return this.state.result;
  }

  /** What the battle waits for, `undefined` once it is over. */
  get next(): BattleTurn | undefined {
    const { state } = this;
    if (state.result) return undefined;
    switch (this.setup.order) {
      case 'phases':
        return {
          type: 'phase',
          side: state.phase!,
          units: this.units(state.phase!)
            .filter((u) => !u.acted)
            .map((u) => u.id),
        };
      case 'rounds': {
        const missing = this.choosing();
        return missing.length > 0
          ? { type: 'choose', units: missing }
          : { type: 'resolve', units: [...state.queue] };
      }
      default:
        return { type: 'unit', side: this.unit(state.active!).side, units: [state.active!] };
    }
  }

  /** Units of the round that have no command yet (`rounds`). */
  private choosing(): string[] {
    const { queue, commands } = this.state;
    return queue.filter((id) => !commands.some((command) => command.unit === id));
  }

  /**
   * A unit by id.
   * @throws Error when there is none.
   */
  unit(id: string): BattleUnit {
    const unit = this.state.units.find((u) => u.id === id);
    if (!unit)
      throw new Error(
        `No unit "${id}" in this battle. Units: ${this.state.units.map((u) => u.id).join(', ')}.`,
      );
    return unit;
  }

  /** Units still standing, of one side or of both. */
  units(side?: BattleSide): BattleUnit[] {
    return this.state.units.filter((u) => standing(u) && (!side || u.side === side));
  }

  /** Stats of a unit now, statuses included. */
  stats(id: string): Stats {
    const unit = this.unit(id);
    const modifiers = unit.statuses
      .map((s) => this.data.statuses[s.status]?.stats)
      .filter((m): m is StatModifiers => m !== undefined);
    return applyModifiers(unit.base, modifiers);
  }

  private stat(unit: BattleUnit, name: keyof Stats): number {
    return this.stats(unit.id)[name] ?? 0;
  }

  /** What a command does: the skill of an attack, a skill, or the use of an item. */
  definitionOf(
    unit: string,
    command: BattleCommand,
  ): (UseDefinition & Partial<SkillDefinition>) | undefined {
    if (command.type === 'attack') {
      const { attack } = this.unit(unit);
      return attack ? this.data.skills[attack] : BASIC_ATTACK;
    }
    return command.type === 'skill'
      ? this.data.skills[command.skill]
      : this.data.items[command.item]?.use;
  }

  /**
   * Units a command can be aimed at; empty when the command needs no target (`self`, `all-`,
   * `random-`) or nobody can be reached.
   *
   * @param from - On a board, as if the unit stood there (after a walk not made yet).
   */
  targets(unit: string, command: BattleCommand, from?: Cell): string[] {
    const use = this.definitionOf(unit, command);
    if (!use || !needsTarget(use)) return [];
    return this.candidates(this.unit(unit), use, from).map((u) => u.id);
  }

  /** Everyone a command touches once aimed at `target`: the whole side, or the blast around it. */
  affected(unit: string, command: BattleCommand, target?: string, from?: Cell): string[] {
    const use = this.definitionOf(unit, command);
    if (!use) return [];
    return this.touched(this.unit(unit), use, target, from).map((u) => u.id);
  }

  private candidates(user: BattleUnit, use: UseDefinition, from = user.cell): BattleUnit[] {
    const rule = use.target;
    if (rule === 'self') return [user];
    const side = rule.includes('enem') ? other(user.side) : user.side;
    const list =
      rule === 'fallen-ally'
        ? this.state.units.filter((u) => u.side === side && u.hp <= 0 && !u.fled)
        : this.units(side);
    if (!this.setup.board) return list;
    const everyone = rule.startsWith('all-');
    const range = { max: everyone ? Infinity : 1, ...use.range };
    // A minimum distance is about aiming at enemies; allies can be helped up close.
    if (side === user.side) range.min = 0;
    return list.filter((u) => u === user || inRange(from!, u.cell!, range));
  }

  private touched(
    user: BattleUnit,
    use: UseDefinition,
    target: string | undefined,
    from?: Cell,
  ): BattleUnit[] {
    const candidates = this.candidates(user, use, from ?? user.cell);
    if (!needsTarget(use)) return candidates;
    const main = candidates.find((u) => u.id === target);
    if (!main) return [];
    if (!this.setup.board || !use.area) return [main];
    // A unit that aims after a walk is not on its old cell any more.
    const place = (u: BattleUnit) => (u === user && from ? from : u.cell!);
    const around = this.state.units.filter(
      (u) =>
        u !== main &&
        u.side === main.side &&
        !u.fled &&
        u.hp > 0 === main.hp > 0 &&
        cellDistance(place(u), place(main)) <= use.area!,
    );
    return [main, ...around];
  }

  /**
   * On a board, the cells a unit can walk to this turn, its own included, with the movement each
   * costs. Allies can be walked through, enemies cannot; nobody stops on a taken cell.
   */
  moveRange(id: string): ReachedCell[] {
    const { board } = this.setup;
    const unit = this.unit(id);
    if (!board || !unit.cell) return [];
    const cells = reach(board, this.data, unit.cell, this.budget(unit), this.enemyCells(unit));
    return cells.filter((cell) => this.canStop(cell, id));
  }

  private canStop(cell: Cell, id: string): boolean {
    return !this.units().some(
      (u) => u.id !== id && u.cell!.column === cell.column && u.cell!.row === cell.row,
    );
  }

  /** Movement a unit has left this turn. */
  private budget(unit: BattleUnit): number {
    return unit.moved || this.isBlocked(unit, 'move') ? 0 : this.stat(unit, 'move');
  }

  private enemyCells(unit: BattleUnit): (index: number) => boolean {
    const cells = this.units(other(unit.side)).map((u) => cellIndex(this.setup.board!, u.cell!));
    return (index) => cells.includes(index);
  }

  /** Cells walked to reach `to` this turn, without the first one; `undefined` when out of reach. */
  path(id: string, to: Cell): Cell[] | undefined {
    const unit = this.unit(id);
    if (!this.moveRange(id).some((c) => c.column === to.column && c.row === to.row))
      return undefined;
    return route(this.setup.board!, this.data, unit.cell!, to, this.enemyCells(unit));
  }

  /** Cells a command reaches from a cell of the board, for drawing the range. */
  rangeCells(id: string, command: BattleCommand, from?: Cell): Cell[] {
    const { board } = this.setup;
    const use = this.definitionOf(id, command);
    const origin = from ?? this.unit(id).cell;
    if (!board || !use || !origin) return [];
    const range = use.range ?? { max: use.target.startsWith('all-') ? Infinity : 1 };
    const cells: Cell[] = [];
    for (let row = 0; row < board.rows; row++)
      for (let column = 0; column < board.columns; column++)
        if (inRange(origin, { column, row }, range)) cells.push({ column, row });
    return cells;
  }

  /**
   * What a damaging command would do to a target, before any roll: for a "hits for 12 to 15" panel.
   * `undefined` when the command does no damage.
   */
  forecast(id: string, command: BattleCommand, target: string): Forecast | undefined {
    const user = this.unit(id);
    const unit = this.unit(target);
    const use = this.definitionOf(id, command);
    const effects = (use?.effects ?? []).filter((e) => e.type === 'damage');
    if (!use || effects.length === 0) return undefined;
    const spread = this.rules.variance ?? 10;
    let min = 0;
    let max = 0;
    for (const effect of effects) {
      const { affinity, base } = this.baseDamage(user, unit, effect, use as SkillDefinition);
      if (affinity === 'immune' || affinity === 'reflect' || affinity === 'absorb') continue;
      const hits = effect.hits ?? 1;
      min += hits * Math.max(1, Math.floor((base * (100 - spread)) / 100));
      max += hits * Math.max(1, Math.floor((base * (100 + spread)) / 100));
    }
    const first = effects[0]!;
    return {
      hit: this.hitChance(unit, first),
      min,
      max,
      critical: this.criticalChance(user, first),
      affinity: this.affinityOf(unit, first, use as SkillDefinition),
    };
  }

  /**
   * Who acts next, in order, the current unit first: for a turn-order bar. Later turns change when
   * speeds change or someone falls.
   */
  upcoming(count = 8): string[] {
    const { state } = this;
    if (state.result) return [];
    if (this.setup.order === 'phases') return this.next!.units.slice(0, count);
    if (this.setup.order === 'rounds') return state.queue.slice(0, count);
    const list = [state.active!];
    if (this.setup.order === 'speed') {
      list.push(...state.queue.filter((id) => standing(this.unit(id))));
      const round = this.bySpeed(this.units()).map((u) => u.id);
      while (list.length < count) list.push(...round);
      return list.slice(0, count);
    }
    const gauges = this.units().map((u) => ({
      id: u.id,
      speed: this.speed(u),
      gauge: u.id === state.active ? u.gauge - FULL : u.gauge,
    }));
    while (list.length < count) {
      const next = fillGauges(gauges);
      next.gauge -= FULL;
      list.push(next.id);
    }
    return list;
  }

  // Checking

  /**
   * Why an action is not allowed now, or `undefined` when it is. Online duels refuse the other
   * player's actions with it, so it trusts nothing.
   *
   * @example
   * ```ts
   * const refusal = battle.check({ type: 'skill', unit: 'noor', skill: 'ember', target: 'moth-1' });
   * if (refusal) showHint(refusal.message); // "Ember costs 4 MP; Noor has 2."
   * ```
   */
  check(action: BattleAction): Refusal | undefined {
    if (this.state.result) return refuse('battle-over', 'The battle is over.');
    switch (action.type) {
      case 'entropy':
        return typeof action.value === 'string'
          ? undefined
          : refuse('bad-action', 'An entropy action needs a text `value`.');
      case 'forfeit':
        return action.side === 'party' || action.side === 'enemies'
          ? undefined
          : refuse('bad-action', `There is no side "${String(action.side)}".`);
      case 'abort':
        return undefined;
      case 'resolve':
        return this.next?.type === 'resolve'
          ? undefined
          : refuse('not-its-turn', 'There is no command to play: units must pick theirs first.');
      case 'end-phase':
        return this.setup.order === 'phases' && this.state.phase === action.side
          ? undefined
          : refuse('not-its-turn', `It is not the phase of "${action.side}".`);
      default:
        return this.checkUnit(action);
    }
  }

  private checkUnit(action: UnitAction): Refusal | undefined {
    const unit = this.state.units.find((u) => u.id === action.unit);
    if (!unit) return refuse('unknown-unit', `There is no unit "${String(action.unit)}".`);
    if (!standing(unit)) return refuse('fallen', `${unit.name} is not fighting any more.`);
    if (!this.next!.units.includes(unit.id) || this.next!.type === 'resolve')
      return refuse('not-its-turn', `It is not the turn of ${unit.name}.`);
    switch (action.type) {
      case 'guard':
      case 'wait':
      case 'auto':
        return undefined;
      case 'flee':
        return this.setup.flee ? undefined : refuse('no-flee', 'Nobody can leave this battle.');
      case 'move':
        return this.checkMove(unit, action.to);
      case 'attack':
      case 'skill':
      case 'item':
        return this.checkUse(unit, action);
      default:
        return refuse(
          'bad-action',
          `Unknown action "${String((action as { type?: unknown }).type)}".`,
        );
    }
  }

  private checkMove(unit: BattleUnit, to: Cell): Refusal | undefined {
    if (!this.setup.board) return refuse('no-board', 'This battle has no board to walk on.');
    if (unit.moved) return refuse('already-moved', `${unit.name} has already walked this turn.`);
    if (this.isBlocked(unit, 'move')) return refuse('blocked', `${unit.name} cannot walk.`);
    if (!Number.isInteger(to?.column) || !Number.isInteger(to?.row) || !this.path(unit.id, to))
      return refuse(
        'unreachable',
        `${unit.name} cannot reach column ${to?.column}, row ${to?.row} this turn.`,
      );
    return undefined;
  }

  /** Whether a command can be used now, whatever its target: greys out menu entries. */
  checkCommand(id: string, command: BattleCommand): Refusal | undefined {
    const unit = this.unit(id);
    if (command.type === 'skill') {
      const skill = this.data.skills[command.skill];
      if (!skill || !unit.skills.includes(command.skill))
        return refuse('unknown-skill', `${unit.name} does not know "${command.skill}".`);
      if (this.isBlocked(unit, 'skills'))
        return refuse('blocked', `${unit.name} cannot use skills.`);
      const wait = unit.cooldowns[command.skill] ?? 0;
      if (wait > 0)
        return refuse('cooldown', `${skill.name ?? command.skill} is ready in ${wait} turn(s).`);
      const { mp = 0, hp = 0 } = skill.cost ?? {};
      if (unit.mp < mp)
        return refuse(
          'cost',
          `${skill.name ?? command.skill} costs ${mp} MP; ${unit.name} has ${unit.mp}.`,
        );
      if (hp > 0 && unit.hp <= hp)
        return refuse(
          'cost',
          `${skill.name ?? command.skill} costs ${hp} HP; ${unit.name} has ${unit.hp}.`,
        );
    } else if (command.type === 'item') {
      const item = this.data.items[command.item];
      if (!item?.use || item.use.where === 'menu')
        return refuse('unknown-item', `"${command.item}" cannot be used in battle.`);
      if (!((this.state.items[unit.side][command.item] ?? 0) > 0))
        return refuse('no-item', `There is no ${item.name ?? command.item} left.`);
    }
    return undefined;
  }

  private checkUse(
    unit: BattleUnit,
    action: Extract<UnitAction, { type: 'attack' | 'skill' | 'item' }>,
  ): Refusal | undefined {
    const refusal = this.checkCommand(unit.id, action);
    if (refusal) return refusal;
    const use = this.definitionOf(unit.id, action)!;
    if (!needsTarget(use))
      return this.candidates(unit, use).length > 0
        ? undefined
        : refuse('out-of-range', 'Nobody is in range.');
    if (action.target === undefined)
      return refuse('target-needed', 'This action needs a `target` (a unit id).');
    if (this.candidates(unit, use).some((u) => u.id === action.target)) return undefined;
    const target = this.state.units.find((u) => u.id === action.target);
    if (!target) return refuse('unknown-unit', `There is no unit "${String(action.target)}".`);
    const side = use.target === 'enemy' ? other(unit.side) : unit.side;
    const rightState = use.target === 'fallen-ally' ? target.hp <= 0 : standing(target);
    return target.side === side && rightState && !target.fled
      ? refuse('out-of-range', `${target.name} is out of range.`)
      : refuse(
          'bad-target',
          `${target.name} cannot be the target: it must be ${TARGET[use.target]}.`,
        );
  }

  private isBlocked(unit: BattleUnit, what: 'skills' | 'move'): boolean {
    return unit.statuses.some((s) => this.data.statuses[s.status]?.blocks?.includes(what));
  }

  // Playing

  /**
   * Plays one action and returns what happened, in order.
   * @throws BattleError when the rules refuse it.
   */
  act(action: BattleAction): BattleEvent[] {
    const refusal = this.check(action);
    if (refusal) throw new BattleError(refusal);
    this.events = [];
    this.run(() => this.apply(action));
    this.actions.push(JSON.parse(JSON.stringify(action)) as BattleAction);
    return this.events;
  }

  /**
   * Plays the next step by itself: the unit's table, the command waiting in `rounds`, or a plain
   * attack for a player's unit. With `phases`, one unit acts; a side with nobody left to act ends
   * its phase.
   */
  auto(): BattleEvent[] {
    const { next } = this;
    if (!next) throw new BattleError(refuse('battle-over', 'The battle is over.'));
    if (next.type === 'resolve') return this.act({ type: 'resolve' });
    return this.act({ type: 'auto', unit: next.units[0]! });
  }

  private run(step: () => void): void {
    this.random.state = [...this.state.random];
    step();
    this.state.random = this.random.state;
  }

  private emit(event: BattleEvent): void {
    this.events.push(event);
  }

  private apply(action: BattleAction): void {
    switch (action.type) {
      case 'entropy':
        this.random.seed(`${this.random.state.join(',')}:${action.value}`);
        return;
      case 'forfeit':
        this.finish(action.side === 'party' ? 'lost' : 'won', action.reason ?? 'surrender');
        return;
      case 'abort':
        this.finish('draw', action.reason);
        return;
      case 'end-phase':
        for (const unit of this.units(action.side)) unit.acted = true;
        this.advance();
        return;
      case 'resolve':
        this.resolveCommand();
        return;
      case 'auto':
        this.playAuto(this.unit(action.unit));
        return;
      default:
        this.play(action);
    }
  }

  private playAuto(unit: BattleUnit): void {
    const actions = decide(this, unit, this.random);
    for (const action of actions) {
      if (this.state.result) return;
      const refusal =
        action.unit === unit.id && action.type !== 'auto' ? this.check(action) : REJECT;
      if (refusal)
        throw new Error(
          `The AI of ${unit.name} picked an action the rules refuse (${action.type}): ${refusal.message} Check it with battle.check() in the AI function.`,
        );
      this.play(action);
    }
    // A walk alone does not end a turn.
    if (actions.at(-1)?.type === 'move' && !this.state.result) this.endTurn(unit);
  }

  private play(action: UnitAction): void {
    const unit = this.unit(action.unit);
    if (this.setup.order === 'rounds') {
      this.state.commands.push({ ...action });
      this.emit({ type: 'command', unit: unit.id });
      if (this.choosing().length === 0) this.sortCommands();
      return;
    }
    const again = this.perform(unit, action);
    if (action.type === 'move' || this.state.result) return;
    if (again && standing(unit)) this.emit({ type: 'one-more', unit: unit.id });
    else this.endTurn(unit);
  }

  private endTurn(unit: BattleUnit): void {
    unit.acted = true;
    if (this.setup.order === 'gauge') {
      unit.gauge -= FULL;
      this.state.turnsInRound++;
      if (this.state.turnsInRound >= this.units().length) this.startRound();
    }
    this.state.active = null;
    this.advance();
  }

  /** Does what an action says. Returns `true` when the unit earned another turn. */
  private perform(unit: BattleUnit, action: UnitAction): boolean {
    switch (action.type) {
      case 'move': {
        const from = unit.cell!;
        const path = this.path(unit.id, action.to)!;
        unit.cell = { column: action.to.column, row: action.to.row };
        unit.moved = true;
        this.emit({ type: 'move', unit: unit.id, from, path });
        return false;
      }
      case 'guard':
        unit.guarding = true;
        this.emit({ type: 'guard', unit: unit.id });
        return false;
      case 'flee':
        this.flee(unit);
        return false;
      case 'attack':
      case 'skill':
      case 'item':
        return this.use(unit, action);
      default:
        return false;
    }
  }

  private flee(unit: BattleUnit): void {
    const speed = (side: BattleSide) => {
      const units = this.units(side);
      return units.reduce((sum, u) => sum + this.stat(u, 'speed'), 0) / Math.max(1, units.length);
    };
    const chance = clamp(
      Math.floor(50 + 2 * (speed(unit.side) - speed(other(unit.side)))) +
        15 * this.state.fleeAttempts,
      10,
      95,
    );
    const success = this.random.int(1, 100) <= chance;
    this.emit({ type: 'flee', unit: unit.id, success });
    if (!success) this.state.fleeAttempts++;
    else if (unit.side === 'party') this.finish('fled');
    else {
      unit.fled = true;
      this.checkEnd();
    }
  }

  private use(
    unit: BattleUnit,
    action: Extract<UnitAction, { type: 'attack' | 'skill' | 'item' }>,
  ): boolean {
    const use = this.definitionOf(unit.id, action)! as SkillDefinition;
    let targets = this.touched(unit, use, action.target);
    if (use.target === 'random-enemy') targets = [this.random.pick(targets)];
    this.emit({ type: 'action', unit: unit.id, action, targets: targets.map((t) => t.id) });
    this.pay(unit, action);
    let again = false;
    for (const target of targets)
      for (const effect of use.effects) {
        const alive = target.hp > 0;
        if (target.fled || alive === (effect.type === 'revive')) continue;
        if (this.applyEffect(unit, target, effect, use)) again = true;
      }
    this.checkEnd();
    return again;
  }

  private pay(unit: BattleUnit, action: UnitAction): void {
    if (action.type === 'item') {
      if (!this.data.items[action.item]!.use!.keep) {
        const bag = this.state.items[unit.side];
        bag[action.item] = bag[action.item]! - 1;
      }
      return;
    }
    if (action.type !== 'skill') return;
    const { cost, cooldown } = this.data.skills[action.skill]!;
    // Its own next turn takes one off before it is checked.
    if (cooldown) unit.cooldowns[action.skill] = cooldown + 1;
    if (!cost?.mp && !cost?.hp) return;
    unit.mp -= cost.mp ?? 0;
    unit.hp -= cost.hp ?? 0;
    this.emit({ type: 'spend', unit: unit.id, mp: unit.mp, hp: unit.hp });
  }

  // Effects

  /** Returns `true` when the effect earned another turn. */
  private applyEffect(
    user: BattleUnit,
    target: BattleUnit,
    effect: Effect,
    use: SkillDefinition,
  ): boolean {
    switch (effect.type) {
      case 'damage': {
        let again = false;
        for (let i = 0; i < (effect.hits ?? 1) && target.hp > 0; i++)
          if (this.hit(user, target, effect, use)) again = true;
        return again;
      }
      case 'heal': {
        const resource = effect.resource ?? 'hp';
        const max = this.stat(target, resource === 'hp' ? 'maxHp' : 'maxMp');
        this.restore(
          target,
          resource,
          (effect.amount ?? 0) +
            Math.floor((max * (effect.percent ?? 0)) / 100) +
            Math.floor((this.stat(user, 'magic') * (effect.power ?? 0)) / 100),
        );
        return false;
      }
      case 'status': {
        const lands =
          !target.immunities.includes(effect.status) &&
          this.random.int(1, 100) <= (effect.chance ?? 100);
        if (lands) this.addStatus(target, effect.status, effect.duration);
        else this.emit({ type: 'status-resisted', unit: target.id, status: effect.status });
        return false;
      }
      case 'cure':
        for (const { status } of [...target.statuses])
          if (
            effect.statuses
              ? effect.statuses.includes(status)
              : (this.data.statuses[status]!.kind ?? 'ailment') === 'ailment'
          )
            this.removeStatus(target, status);
        return false;
      case 'revive':
        target.hp = Math.max(1, Math.floor((this.stat(target, 'maxHp') * effect.percent) / 100));
        target.gauge = 0;
        this.placeRevived(target);
        this.emit({ type: 'revived', unit: target.id, hp: target.hp });
        return false;
    }
  }

  private affinityOf(
    target: BattleUnit,
    effect: DamageEffect,
    use: Pick<SkillDefinition, 'element'>,
  ): Affinity | null {
    const element = effect.element ?? use.element;
    return element ? (target.affinities[element] ?? null) : null;
  }

  private hitChance(target: BattleUnit, effect: DamageEffect): number {
    const ground = this.terrainOf(target)?.evasion ?? 0;
    return clamp((effect.accuracy ?? 100) - this.stat(target, 'evasion') - ground, 0, 100);
  }

  private criticalChance(user: BattleUnit, effect: DamageEffect): number {
    return clamp(this.stat(user, 'critical') + (effect.critical ?? 0), 0, 100);
  }

  private terrainOf(unit: BattleUnit) {
    const { board } = this.setup;
    return board && unit.cell
      ? this.data.terrains[board.terrain[cellIndex(board, unit.cell)]!]
      : undefined;
  }

  /** Damage before the roll and the critical hit. */
  private baseDamage(
    user: BattleUnit,
    target: BattleUnit,
    effect: DamageEffect,
    use: Pick<SkillDefinition, 'element'>,
  ): { affinity: Affinity | null; base: number } {
    const stat = effect.stat ?? 'attack';
    const against = effect.against ?? (stat === 'magic' ? 'resistance' : 'defense');
    const { rules } = this;
    let base = (rules.damage ?? defaultDamage)({
      attacker: user,
      target,
      effect,
      attack: this.stat(user, stat),
      defense: this.stat(target, against),
    });
    const affinity = this.affinityOf(target, effect, use);
    if (affinity === 'weak') base = (base * (rules.weak ?? 150)) / 100;
    if (affinity === 'resist') base = (base * (rules.resist ?? 50)) / 100;
    if (target.guarding) base = (base * (rules.guard ?? 50)) / 100;
    base = (base * (100 - clamp(this.terrainOf(target)?.defense ?? 0, -100, 100))) / 100;
    return { affinity, base };
  }

  /** One hit. Returns `true` when it earned another turn. */
  private hit(
    user: BattleUnit,
    target: BattleUnit,
    effect: DamageEffect,
    use: SkillDefinition,
  ): boolean {
    const { affinity, base } = this.baseDamage(user, target, effect, use);
    if (affinity === 'immune') {
      this.emit({ type: 'no-effect', unit: target.id, affinity });
      return false;
    }
    if (this.random.int(1, 100) > this.hitChance(target, effect)) {
      this.emit({ type: 'miss', unit: target.id });
      return false;
    }
    const critical = this.random.int(1, 100) <= this.criticalChance(user, effect);
    const spread = this.rules.variance ?? 10;
    let amount = (base * this.random.int(100 - spread, 100 + spread)) / 100;
    if (critical) amount = (amount * (this.rules.critical ?? 150)) / 100;
    amount = Math.max(1, Math.floor(amount));
    if (affinity === 'absorb') {
      this.restore(target, 'hp', amount);
      return false;
    }
    const reflected = affinity === 'reflect';
    if (reflected) this.emit({ type: 'no-effect', unit: target.id, affinity });
    const victim = reflected ? user : target;
    const lost = this.hurt(victim, amount, {
      source: user.id,
      critical,
      affinity,
      element: effect.element ?? use.element ?? null,
      status: null,
    });
    if (effect.drain && !reflected && user.hp > 0)
      this.restore(user, 'hp', Math.floor((lost * effect.drain) / 100));
    const falls =
      this.setup.oneMore && !reflected && (critical || affinity === 'weak') && !target.down;
    if (!falls) return false;
    if (target.hp > 0) {
      target.down = true;
      this.emit({ type: 'down', unit: target.id });
    }
    return true;
  }

  private hurt(
    unit: BattleUnit,
    amount: number,
    cause: Pick<
      Extract<BattleEvent, { type: 'damage' }>,
      'source' | 'critical' | 'affinity' | 'element' | 'status'
    >,
  ): number {
    const lost = Math.min(unit.hp, amount);
    unit.hp -= lost;
    this.emit({ type: 'damage', unit: unit.id, amount, hp: unit.hp, ...cause });
    if (unit.hp === 0) {
      unit.statuses = [];
      unit.guarding = false;
      unit.down = false;
      this.emit({ type: 'defeated', unit: unit.id });
    } else if (cause.source !== null) {
      for (const { status } of [...unit.statuses])
        if (this.data.statuses[status]!.endsOnDamage) this.removeStatus(unit, status);
    }
    return lost;
  }

  private restore(unit: BattleUnit, resource: 'hp' | 'mp', amount: number): void {
    const max = this.stat(unit, resource === 'hp' ? 'maxHp' : 'maxMp');
    const before = unit[resource];
    unit[resource] = Math.max(before, Math.min(max, before + amount));
    this.emit({
      type: 'heal',
      unit: unit.id,
      resource,
      amount: unit[resource] - before,
      value: unit[resource],
    });
  }

  private addStatus(unit: BattleUnit, status: StatusName, duration?: number): void {
    const definition = this.data.statuses[status]!;
    for (const cancelled of definition.cancels ?? [])
      if (unit.statuses.some((s) => s.status === cancelled)) this.removeStatus(unit, cancelled);
    const turns = duration ?? definition.duration;
    const present = unit.statuses.find((s) => s.status === status);
    if (!present) unit.statuses.push(turns === undefined ? { status } : { status, turns });
    else if (turns === undefined) delete present.turns;
    else if (present.turns !== undefined) present.turns = Math.max(present.turns, turns);
    this.clampPoints(unit);
    this.emit({ type: 'status', unit: unit.id, status, turns: turns ?? null });
  }

  private removeStatus(unit: BattleUnit, status: StatusName): void {
    unit.statuses = unit.statuses.filter((s) => s.status !== status);
    this.clampPoints(unit);
    this.emit({ type: 'status-ended', unit: unit.id, status });
  }

  /** A status that changes `maxHp` or `maxMp` must not leave more points than the maximum. */
  private clampPoints(unit: BattleUnit): void {
    unit.hp = Math.min(unit.hp, this.stat(unit, 'maxHp'));
    unit.mp = Math.min(unit.mp, this.stat(unit, 'maxMp'));
  }

  /** Someone may stand where the unit fell: it comes back on the nearest free cell. */
  private placeRevived(unit: BattleUnit): void {
    const { board } = this.setup;
    if (!board || !unit.cell) return;
    for (const cell of reach(board, this.data, unit.cell, Infinity))
      if (this.canStop(cell, unit.id)) {
        unit.cell = { column: cell.column, row: cell.row };
        return;
      }
  }

  // Turns

  private speed(unit: BattleUnit): number {
    return Math.max(1, this.stat(unit, 'speed'));
  }

  /** Fastest first; equal speeds keep the order of the setup, the party first. */
  private bySpeed(units: BattleUnit[]): BattleUnit[] {
    const speeds = new Map(units.map((u) => [u, this.speed(u)]));
    return [...units].sort((a, b) => speeds.get(b)! - speeds.get(a)!);
  }

  private startRound(): void {
    if (this.state.result) return;
    if (this.state.round >= this.setup.maxRounds) {
      this.finish('draw');
      return;
    }
    this.state.round++;
    this.state.turnsInRound = 0;
    this.emit({ type: 'round', round: this.state.round });
    if (this.setup.order === 'speed')
      this.state.queue = this.bySpeed(this.units()).map((u) => u.id);
    if (this.setup.order === 'rounds') {
      this.state.commands = [];
      this.state.queue = [];
      const ready = this.units().filter((unit) => this.startTurn(unit));
      this.state.queue = ready.filter(standing).map((u) => u.id);
    }
    if (this.setup.order === 'phases') this.startPhase(this.setup.first);
  }

  private startPhase(side: BattleSide): void {
    this.state.phase = side;
    this.emit({ type: 'phase', side });
    for (const unit of this.units(side)) {
      unit.acted = !this.startTurn(unit);
      if (this.state.result) return;
    }
  }

  /** Moves on to whoever acts next, or to the end. */
  private advance(): void {
    for (let i = 0; i < MAX_IDLE_TURNS && !this.state.result; i++) if (this.findNext()) return;
    if (!this.state.result) this.finish('draw');
  }

  /** One step towards the next decision; `true` when there is one. */
  private findNext(): boolean {
    const { state, setup } = this;
    if (setup.order === 'phases') {
      if (this.units(state.phase!).some((u) => !u.acted)) return true;
      if (state.phase === setup.first) this.startPhase(other(setup.first));
      else this.startRound();
      return false;
    }
    if (setup.order === 'rounds') {
      state.queue = state.queue.filter((id) => standing(this.unit(id)));
      if (state.queue.length > 0) return true;
      this.startRound();
      return false;
    }
    if (state.active) return true;
    if (setup.order === 'speed') {
      const id = state.queue.shift();
      if (id === undefined) this.startRound();
      else if (standing(this.unit(id))) this.give(this.unit(id));
      return false;
    }
    const units = this.units();
    const gauges = units.map((u) => ({ unit: u, speed: this.speed(u), gauge: u.gauge }));
    const next = fillGauges(gauges).unit;
    for (const { unit, gauge } of gauges) unit.gauge = gauge;
    this.give(next);
    return false;
  }

  private give(unit: BattleUnit): void {
    this.emit({ type: 'turn', unit: unit.id });
    if (this.startTurn(unit)) {
      this.state.active = unit.id;
    } else if (this.setup.order === 'gauge') {
      unit.gauge -= FULL;
      if (++this.state.turnsInRound >= this.units().length) this.startRound();
    }
  }

  /** Start of a unit's turn: statuses and ground act. Returns `false` when the turn is lost. */
  private startTurn(unit: BattleUnit): boolean {
    unit.turns++;
    unit.guarding = false;
    unit.down = false;
    unit.moved = false;
    unit.acted = false;
    for (const skill of Object.keys(unit.cooldowns) as (keyof typeof unit.cooldowns)[]) {
      const left = unit.cooldowns[skill]! - 1;
      if (left > 0) unit.cooldowns[skill] = left;
      else delete unit.cooldowns[skill];
    }
    for (const s of [...unit.statuses]) if (s.turns === 0) this.removeStatus(unit, s.status);
    const ground = this.terrainOf(unit)?.heal ?? 0;
    this.drift(unit, share(this.stat(unit, 'maxHp'), ground), null);
    let lost: StatusName | undefined;
    for (const s of [...unit.statuses]) {
      const definition = this.data.statuses[s.status]!;
      const { hp = 0, hpPercent = 0, mp = 0 } = definition.everyTurn ?? {};
      const change = hp + share(this.stat(unit, 'maxHp'), hpPercent);
      this.drift(unit, change, s.status);
      if (unit.hp <= 0) break;
      if (mp > 0) this.restore(unit, 'mp', mp);
      else if (mp < 0) {
        unit.mp = Math.max(0, unit.mp + mp);
        this.emit({ type: 'spend', unit: unit.id, mp: unit.mp, hp: unit.hp });
      }
      const sure = (definition.blockChance ?? 100) >= 100;
      // In `rounds` a partial chance is rolled when the command is played, not before it is picked.
      if (!lost && (sure || this.setup.order !== 'rounds') && this.losesTurn(s.status))
        lost = s.status;
      if (s.turns !== undefined) s.turns--;
    }
    this.checkEnd();
    if (this.state.result || unit.hp <= 0) return false;
    if (lost) this.emit({ type: 'skipped', unit: unit.id, status: lost });
    return !lost;
  }

  private losesTurn(status: StatusName): boolean {
    const { blocks, blockChance = 100 } = this.data.statuses[status]!;
    if (!blocks?.includes('act')) return false;
    return blockChance >= 100 || this.random.int(1, 100) <= blockChance;
  }

  /** Damage or healing that nobody does: a status or the ground. */
  private drift(unit: BattleUnit, change: number, status: StatusName | null): void {
    if (unit.hp <= 0) return;
    if (change > 0) this.restore(unit, 'hp', change);
    else if (change < 0)
      this.hurt(unit, -change, {
        source: null,
        critical: false,
        affinity: null,
        element: null,
        status,
      });
  }

  // `rounds` order

  private sortCommands(): void {
    const { state } = this;
    const priority = (id: string) => {
      const command = state.commands.find((c) => c.unit === id)!;
      if (command.type === 'guard') return 1000;
      if (command.type === 'flee') return 500;
      return command.type === 'skill' ? (this.data.skills[command.skill]!.priority ?? 0) : 0;
    };
    const order = this.bySpeed(state.queue.map((id) => this.unit(id))).map((u) => u.id);
    state.queue = order.sort((a, b) => priority(b) - priority(a));
  }

  private resolveCommand(): void {
    const { state } = this;
    const unit = this.unit(state.queue.shift()!);
    const command = state.commands.find((c) => c.unit === unit.id)!;
    this.emit({ type: 'turn', unit: unit.id });
    const stun = unit.statuses.find((s) => this.losesTurn(s.status));
    if (stun) this.emit({ type: 'skipped', unit: unit.id, status: stun.status });
    else this.performLate(unit, command);
    state.commands = state.commands.filter((c) => c !== command);
    if (!state.result) this.advance();
  }

  /** Plays a command picked before the round: things may have changed since. */
  private performLate(unit: BattleUnit, command: UnitAction): void {
    if (command.type !== 'attack' && command.type !== 'skill' && command.type !== 'item') {
      this.perform(unit, command);
      return;
    }
    let action = command;
    let refusal = this.checkUse(unit, action);
    if (refusal?.code === 'bad-target') {
      // Its target fell: the next one on that side takes its place.
      const target = this.candidates(unit, this.definitionOf(unit.id, action)!)[0];
      if (target) {
        action = { ...action, target: target.id };
        refusal = this.checkUse(unit, action);
      }
    }
    if (refusal) this.emit({ type: 'failed', unit: unit.id, code: refusal.code });
    else this.perform(unit, action);
  }

  // End

  private checkEnd(): void {
    if (this.state.result) return;
    const party = this.units('party').length;
    const enemies = this.units('enemies').length;
    // The party wins a double knock-out only if someone of it stands.
    if (party === 0) this.finish('lost');
    else if (enemies === 0) this.finish('won');
  }

  private finish(outcome: BattleResult['outcome'], reason: BattleResult['reason'] = null): void {
    const { state, setup } = this;
    if (state.result) return;
    state.active = null;
    state.queue = [];
    state.commands = [];
    state.phase = null;
    const used = Object.keys(setup.items.party) as (keyof typeof setup.items.party)[];
    state.result = {
      outcome,
      winner: outcome === 'won' ? 'party' : outcome === 'lost' ? 'enemies' : null,
      reason,
      rounds: state.round,
      rewards: outcome === 'won' ? this.rewards() : { experience: 0, money: 0, items: [] },
      party: state.units
        .filter((u) => u.side === 'party')
        .map((u) => ({
          id: u.id,
          hp: u.hp,
          mp: u.mp,
          statuses: u.statuses
            .filter((s) => this.data.statuses[s.status]!.persists)
            .map((s) => ({ ...s })),
        })),
      itemsUsed: used
        .map((item) => ({ item, count: setup.items.party[item]! - state.items.party[item]! }))
        .filter(({ count }) => count > 0),
    };
    this.emit({ type: 'end', result: JSON.parse(JSON.stringify(state.result)) as BattleResult });
  }

  private rewards(): BattleResult['rewards'] {
    const total: BattleResult['rewards'] = { experience: 0, money: 0, items: [] };
    for (const unit of this.state.units) {
      if (unit.side !== 'enemies' || unit.fled || !unit.actor) continue;
      const enemy = this.data.enemies[unit.actor];
      total.experience += enemy?.experience ?? 0;
      total.money += enemy?.money ?? 0;
      for (const drop of enemy?.drops ?? []) {
        if (this.random.int(1, 100) > (drop.chance ?? 100)) continue;
        const present = total.items.find((i) => i.item === drop.item);
        if (present) present.count += drop.count ?? 1;
        else total.items.push({ item: drop.item, count: drop.count ?? 1 });
      }
    }
    return total;
  }

  // Saving

  /** The setup and every action so far: enough to play the battle again with {@link Battle.replay}. */
  get log(): BattleLog {
    return JSON.parse(
      JSON.stringify({ version: 1, setup: this.setup, actions: this.actions }),
    ) as BattleLog;
  }

  /** 32-bit hash of the state: equal on two machines when their battles are. */
  checksum(): number {
    return hashJson(this.state);
  }

  /**
   * Puts the battle back in a state read earlier from {@link state}, for rollback and undo. The log
   * is not shortened: a battle that goes back cannot be replayed from its log.
   */
  load(state: BattleState): void {
    this.state = JSON.parse(JSON.stringify(state)) as BattleState;
  }

  /**
   * Plays a log again.
   *
   * @param onAction - Called after each action, to compare checksums or to show the replay.
   * @throws BattleError when the log does not fit the definitions (another version of the game).
   *
   * @example
   * ```ts
   * const again = Battle.replay(rpg, JSON.parse(saved), { rules });
   * console.log(again.checksum() === battle.checksum()); // true
   * ```
   */
  static replay(
    data: RpgData,
    log: BattleLog,
    options: {
      /** The rules the battle was played with. */
      rules?: BattleRules;
      /** Called after each action. */
      onAction?: (battle: Battle, action: BattleAction, events: BattleEvent[]) => void;
    } = {},
  ): Battle {
    const battle = new Battle(data, log.setup, options.rules);
    for (const action of log.actions) {
      const events = battle.act(action);
      options.onAction?.(battle, action, events);
    }
    return battle;
  }

  /**
   * Continues a battle saved as `{ setup: battle.setup, state: battle.state }`.
   *
   * @example
   * ```ts
   * const battle = Battle.resume(rpg, save.battle, rules);
   * ```
   */
  static resume(
    data: RpgData,
    saved: {
      /** `battle.setup`. */
      setup: BattleSetup;
      /** `battle.state`. */
      state: BattleState;
    },
    rules?: BattleRules,
  ): Battle {
    const battle = new Battle(data, saved.setup, rules);
    battle.load(saved.state);
    return battle;
  }
}

const REJECT = refuse('bad-action', 'It is for another unit, or is `auto` again.');

const TARGET: Record<UseDefinition['target'], string> = {
  enemy: 'a standing enemy',
  'all-enemies': 'an enemy',
  'random-enemy': 'an enemy',
  ally: 'a standing ally',
  'all-allies': 'an ally',
  self: 'the user',
  'fallen-ally': 'a fallen ally',
};

/** `true` for rules where the player points at someone. */
export function needsTarget(use: UseDefinition): boolean {
  return use.target === 'enemy' || use.target === 'ally' || use.target === 'fallen-ally';
}

/** Runs time until a gauge is full; returns the fullest one, the first in the list when equal. */
function fillGauges<T extends { speed: number; gauge: number }>(gauges: readonly T[]): T {
  const ticks = Math.max(0, Math.min(...gauges.map((g) => Math.ceil((FULL - g.gauge) / g.speed))));
  for (const g of gauges) g.gauge += g.speed * ticks;
  return gauges.reduce((best, g) => (g.gauge > best.gauge ? g : best));
}

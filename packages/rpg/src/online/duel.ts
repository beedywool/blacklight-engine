import { EventBus, type Cell } from '@blacklight/core';
import { LockstepSession, type OnlineMatch, type Turn } from '@blacklight/net';
import type { RpgData } from '../model/index';
import {
  Battle,
  createBattle,
  type BattleAction,
  type BattleController,
  type BattleOptions,
  type BattleRules,
  type BattleSide,
  type BattleStep,
  type ForfeitReason,
} from '../battle/index';
import { autoStep, undecided } from '../battle/controller';
import { sha256 } from './sha256';
import { readTeam, type DuelTeam } from './team';

/** Options of {@link Duel}. Both machines must pass the same ones, `team` excepted. */
export interface DuelOptions {
  /** Definitions of the game. */
  data: RpgData;
  /** This player's team; left out by a spectator. */
  team?: DuelTeam;
  /** Formulas and AI functions. */
  rules?: BattleRules;
  /**
   * Refuses a team the game does not allow (too strong, a skill nobody can have): returns why, or
   * nothing to accept. It runs on both machines and on both teams: a team is made on the other
   * player's machine, so this is where cheating with stats is caught.
   */
  accept?: (team: DuelTeam) => string | undefined;
  /** How the battle is played: turn order, `oneMore`, board… */
  battle?: Pick<BattleOptions, 'order' | 'oneMore' | 'board' | 'first' | 'maxRounds'>;
  /** With a board, where each side's units start, in team order. */
  cells?: {
    /** Player 1's cells. */
    party: Cell[];
    /** Player 2's cells. */
    enemies: Cell[];
  };
  /** Milliseconds to decide; after that the units play by themselves. @defaultValue `60000` */
  turnTime?: number;
  /**
   * Milliseconds to wait for an answer that needs no thinking, before the other player loses by
   * timeout. It is added to `turnTime` while the other player decides. @defaultValue `15000`
   */
  patience?: number;
}

/** How a duel ended. */
export interface DuelEnd {
  /** The winner, `null` when there is none. */
  winner: BattleSide | null;
  /** Whether this machine's player won; `null` without a winner or for a spectator. */
  won: boolean | null;
  /** Set when it was not fought to the end. */
  reason: ForfeitReason | null;
}

/** Events of a {@link Duel}. */
export interface DuelEvents {
  /** Both teams are known: the battle can be shown. */
  ready: Battle;
  /** An action was played here. The other machine plays the same one. */
  step: BattleStep;
  /** The duel is over. */
  end: DuelEnd;
}

/** First a fingerprint of what the player decided, then the decision and the key to check it. */
type DuelMove = { c: string } | { v: string; n: string };

/** Longest decision accepted, in characters (a team is the longest one). */
const MAX_REVEAL = 64_000;
const CHOICES = new Set([
  'attack',
  'skill',
  'item',
  'guard',
  'flee',
  'move',
  'wait',
  'auto',
  'end-phase',
  'forfeit',
]);

/**
 * A battle between two players over `@blacklight/net`. Both machines run the battle and only
 * exchange decisions, each in two steps: first a fingerprint (SHA-256) of the decision, then the
 * decision itself once both fingerprints are in. So a modified game cannot see the other player's
 * command before its own is fixed, nor change it afterwards; every action is checked against the
 * rules and against who owns the unit before it is played. Both players also add random text to
 * each exchange, so nobody knows the next roll.
 *
 * Player 1 is the `party` side, player 2 the `enemies` side. Call {@link poll} at every step; give
 * the duel to `playBattle` or `TacticsView` as their `controller`.
 *
 * @example
 * ```ts
 * const match = await relay.match();
 * const duel = new Duel(match, { data: rpg, team: { units: party }, battle: { order: 'rounds' } });
 * relay.events.on('close', () => duel.connectionLost());
 * this.listen(this.game.events, 'step', () => duel.poll());
 * const battle = await duel.ready;
 * await playBattle(this, battle, { controller: duel });
 * ```
 */
export class Duel implements BattleController {
  /** `ready`, every `step`, and `end`. */
  readonly events = new EventBus<DuelEvents>();
  /** The side played here, `null` for a spectator. */
  readonly side: BattleSide | null;
  /** Resolves when both teams are known; rejects when the duel ends before. */
  readonly ready: Promise<Battle>;
  /** How it ended, `null` while it goes on. */
  ended: DuelEnd | null = null;

  private readonly session: LockstepSession<DuelMove>;
  private readonly player: number | undefined;
  private current: Battle | undefined;
  private exchange = 0;
  /** Fingerprints of both players, once in: the exchange is then in its second half. */
  private commits: string[] | undefined;
  private secret: { v: string; n: string } | undefined;
  private chosen: BattleAction[] = [];
  private surrendering = false;
  private steps: BattleStep[] = [];
  private wake: (() => void) | undefined;
  private waited = 0;
  private settle!: { resolve: (battle: Battle) => void; reject: (error: Error) => void };

  constructor(
    /** The match, from `RelayClient.match()` or a `SimulatedNetwork`. */
    readonly match: OnlineMatch,
    private readonly options: DuelOptions,
  ) {
    if (match.players.length !== 2 || match.local.length > 1)
      throw new Error(
        `A duel is between 2 players on 2 machines; this match has ${match.players.length} (${match.local.length} here). Create the room with \`maxPlayers: 2\`.`,
      );
    if (match.late) throw new Error('A duel cannot be joined after it started.');
    this.player = match.local[0];
    this.side = this.player === undefined ? null : sideOf(this.player);
    if (this.side && !options.team) throw new Error('A player of a duel needs a `team`.');
    this.ready = new Promise((resolve, reject) => (this.settle = { resolve, reject }));
    // The end is also an event: a game that only listens to it must not get an unhandled rejection.
    this.ready.catch(() => {});
    this.session = new LockstepSession<DuelMove>(match, {
      order: 'simultaneous',
      state: () => (this.current ? this.current.checksum() : this.exchange),
    });
    this.session.events.on('turn', (turn) => this.onTurn(turn));
    this.session.events.on('leave', ({ players }) => {
      const player = players[0];
      if (player !== undefined) this.end(sideOf(player), 'disconnected');
    });
    this.session.events.on('desync', () => this.end(null, 'desync'));
  }

  /**
   * The battle.
   * @throws Error before {@link ready}.
   */
  get battle(): Battle {
    if (!this.current) throw new Error('The duel has not started: await duel.ready first.');
    return this.current;
  }

  /** Milliseconds left to decide, for a countdown; `undefined` when it is not this player's turn. */
  get timeLeft(): number | undefined {
    return this.waiting().length > 0 ? Math.max(0, this.turnTime - this.waited) : undefined;
  }

  private get turnTime(): number {
    return this.options.turnTime ?? 60_000;
  }

  /** Units this player still decides for; empty once the decision is sent. */
  waiting(): string[] {
    if (this.ended || this.secret || !this.current || this.surrendering) return [];
    const missing = undecided(this.current, this.side);
    if (this.current.next?.type === 'choose')
      return missing.filter((id) => !this.chosen.some((a) => 'unit' in a && a.unit === id));
    return this.chosen.length > 0 ? [] : missing;
  }

  /**
   * Decides for this player's units. With the `rounds` order, the decision is sent once every unit
   * has a command.
   * @throws Error for an action that is not allowed, before anything is sent.
   */
  choose(actions: BattleAction[]): void {
    if (actions.length === 0) return;
    // Tried on a copy: an action refused by the other machine would lose the duel.
    const { data, rules } = this.options;
    const copy = Battle.resume(data, this.battle, rules);
    for (const action of actions) {
      const refusal = refusalFor(copy, action, this.side);
      if (refusal) throw new Error(refusal);
      copy.act(action);
    }
    this.chosen.push(...actions);
    this.poll(0);
  }

  /** Gives up at the next exchange. */
  surrender(): void {
    this.surrendering = true;
  }

  /**
   * Reads the network, sends what is ready and keeps time. Call it once per game step.
   *
   * @param ms - Time since the last call. @defaultValue one step at 60 per second
   */
  poll(ms = 1000 / 60): void {
    this.waited += ms;
    if (!this.ended) this.keepTime();
    do this.session.poll();
    while (!this.ended && this.send());
  }

  private keepTime(): void {
    const waiting = this.waiting();
    if (waiting.length > 0 && this.waited > this.turnTime)
      this.chosen.push(
        ...(this.battle.next?.type === 'phase'
          ? [{ type: 'end-phase' as const, side: this.side! }]
          : waiting.map((unit) => ({ type: 'auto' as const, unit }))),
      );
    const missing = this.session.waitingFor().filter((player) => player !== this.player);
    if (missing.length === 0 || (this.player && this.session.canPlay(this.player))) return;
    const thinks =
      !this.commits && (!this.current || undecided(this.current, sideOf(missing[0]!)).length > 0);
    if (this.waited > (this.options.patience ?? 15_000) + (thinks ? this.turnTime : 0))
      this.end(sideOf(missing[0]!), 'timeout');
  }

  /** Sends the next half of the exchange when it is ready. Returns `true` when it did. */
  private send(): boolean {
    if (this.player === undefined || !this.session.canPlay(this.player)) return false;
    if (this.commits) {
      this.session.submit({ ...this.secret! });
      return true;
    }
    const decision = this.decision();
    if (decision === undefined) return false;
    this.secret = { v: JSON.stringify(decision), n: nonce() };
    this.chosen = [];
    this.session.submit({ c: this.fingerprint(this.player, this.secret) });
    return true;
  }

  /** What to send in this exchange: the team, actions, `null` when only the other side decides. */
  private decision(): DuelTeam | BattleAction[] | null | undefined {
    if (!this.current) return this.options.team;
    if (this.surrendering) return [{ type: 'forfeit', side: this.side! }];
    if (this.waiting().length > 0) return undefined;
    return this.chosen.length > 0 ? this.chosen : null;
  }

  /** Bound to the match, the exchange and the player, so it cannot be copied or sent again. */
  private fingerprint(player: number, { v, n }: { v: string; n: string }): string {
    return sha256([this.match.seed, this.exchange, player, n, v].join('|'));
  }

  private onTurn({ moves }: Turn<DuelMove>): void {
    if (this.ended) return;
    this.waited = 0;
    if (!this.commits) {
      this.commits = moves.map((move) => String((move as { c?: unknown } | null)?.c));
      return;
    }
    const players = this.match.players.map((p) => p.number).sort((a, b) => a - b);
    const reveals = moves.map((move) => move as { v?: unknown; n?: unknown } | null);
    for (const [i, player] of players.entries()) {
      const { v, n } = reveals[i] ?? {};
      const honest =
        typeof v === 'string' &&
        typeof n === 'string' &&
        v.length <= MAX_REVEAL &&
        this.fingerprint(player, { v, n }) === this.commits[i];
      if (!honest) return this.end(sideOf(player), 'invalid');
    }
    const values = reveals.map((r) => parse(r!.v as string));
    const entropy = sha256(reveals.map((r) => r!.n as string).join('|'));
    this.commits = undefined;
    this.secret = undefined;
    this.exchange++;
    if (!this.current) this.begin(values, entropy);
    else this.playDecisions(values, entropy);
  }

  private begin(values: unknown[], entropy: string): void {
    const { data, cells, accept } = this.options;
    const teams: DuelTeam[] = [];
    for (const [i, value] of values.entries()) {
      const side = sideOf(i + 1);
      try {
        const team = readTeam(value, data, `${i + 1}:`, cells?.[side]);
        const problem = accept?.(team);
        if (problem) throw new Error(problem);
        teams.push(team);
      } catch (error) {
        return this.end(side, 'invalid', (error as Error).message);
      }
    }
    this.current = createBattle(data, {
      ...this.options.battle,
      seed: `${this.match.seed}:${entropy}`,
      party: teams[0]!.units,
      enemies: teams[1]!.units,
      items: { party: teams[0]!.items ?? {}, enemies: teams[1]!.items ?? {} },
      flee: false,
      rules: this.options.rules,
    });
    this.settle.resolve(this.current);
    this.events.emit('ready', this.current);
    this.playOthers();
  }

  private playDecisions(values: unknown[], entropy: string): void {
    const battle = this.battle;
    const players: BattleSide[] = ['party', 'enemies'];
    const must = players.map((side) => undecided(battle, side).length > 0);
    this.play({ type: 'entropy', value: entropy });
    for (const [i, value] of values.entries()) {
      if (battle.result) break;
      const side = sideOf(i + 1);
      const actions = value === null ? [] : value;
      // Someone who must decide and sends nothing would stop the duel for both.
      if (
        !Array.isArray(actions) ||
        actions.length > 2 * battle.state.units.length ||
        (must[i] && actions.length === 0)
      )
        return this.end(side, 'invalid');
      for (const action of actions as BattleAction[]) {
        if (battle.result) break;
        if (refusalFor(battle, action, side)) return this.end(side, 'invalid');
        this.play(action);
      }
      if (battle.next?.type === 'choose' && undecided(battle, side).length > 0)
        return this.end(side, 'invalid');
    }
    this.playOthers();
  }

  /** Plays what needs no player: units with an AI, and the commands of a round. */
  private playOthers(): void {
    const { battle } = this;
    while (battle.next) {
      if (undecided(battle, 'party').length > 0 || undecided(battle, 'enemies').length > 0) break;
      const step = autoStep(battle);
      this.record(step);
    }
    if (battle.result) this.finish(battle.result.winner, battle.result.reason);
    this.wake?.();
  }

  private play(action: BattleAction): void {
    this.record({ action, events: this.battle.act(action) });
  }

  private record(step: BattleStep): void {
    this.steps.push(step);
    this.events.emit('step', step);
  }

  /** Steps played since the last call; waits for the other player when there is none. */
  async next(): Promise<BattleStep[]> {
    if (this.steps.length === 0 && !this.ended)
      await new Promise<void>((resolve) => (this.wake = resolve));
    this.wake = undefined;
    const steps = this.steps;
    this.steps = [];
    return steps;
  }

  /** Ends the duel because `loser` left, cheated or went silent; `null` when nobody is to blame. */
  private end(loser: BattleSide | null, reason: ForfeitReason, detail = ''): void {
    if (this.ended) return;
    if (this.current && !this.current.result)
      this.play(loser ? { type: 'forfeit', side: loser, reason } : { type: 'abort', reason });
    const winner = loser && (loser === 'party' ? 'enemies' : 'party');
    this.finish(winner, reason);
    this.settle.reject(new Error(`The duel ended before it started (${reason}). ${detail}`.trim()));
  }

  private finish(winner: BattleSide | null, reason: ForfeitReason | null): void {
    if (this.ended) return;
    this.ended = { winner, won: winner && this.side ? winner === this.side : null, reason };
    this.events.emit('end', this.ended);
    this.wake?.();
  }

  /**
   * This machine lost its own connection (the relay's `close` event): the other player wins. The
   * relay tells the other machine by itself.
   */
  connectionLost(): void {
    this.end(this.side, 'disconnected');
  }

  /** Stops listening to the match. After the end, keep polling until the screen closes: the other
   * machine may still need the last message. */
  dispose(): void {
    this.session.dispose();
  }
}

/** Why a player may not do this: not its unit, or against the rules. */
function refusalFor(
  battle: Battle,
  action: BattleAction,
  side: BattleSide | null,
): string | undefined {
  if (typeof action !== 'object' || action === null || !CHOICES.has(action.type))
    return 'This is not something a player can do.';
  if ('side' in action && action.side !== side) return 'This is the other side.';
  if (
    'unit' in action &&
    !battle.state.units.some((u) => u.id === action.unit && u.side === side && u.ai === null)
  )
    return 'This unit belongs to somebody else.';
  return battle.check(action)?.message;
}

function sideOf(player: number): BattleSide {
  return player === 1 ? 'party' : 'enemies';
}

function parse(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

/** 128 random bits: without them, a fingerprint of "attack" would be easy to recognise. */
function nonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

import type { GameState } from '@blacklight/core';
import { requireName } from '../model/define';
import type { QuestName, QuestStepName } from '../model/index';
import type { Rpg } from '../rpg';
import { holds, type QuestStatus } from './condition';
import type { QuestDefinition, QuestList } from './define';

/** A quest as the save holds it. */
export interface QuestState {
  /** Where it stands. */
  status: Exclude<QuestStatus, 'none'>;
  /** Step being played, or the last one that was. */
  step: string;
  /** Its place in the order quests were started, from 1. */
  order: number;
}

/** A quest with its definition, for a journal. */
export interface QuestEntry extends QuestState {
  /** The quest. */
  quest: QuestName;
  /** Its definition. */
  definition: QuestDefinition;
  /** Steps done, in order. */
  done: string[];
}

/**
 * The quests of the party: `rpg.quests`. They live in `game.state`, so they are saved, loaded and
 * rewound with the rest; every change is also an event of `rpg.events`.
 *
 * @example
 * ```ts
 * const { quests } = rpgOf(this.game);
 * quests.start('lost-bell');
 * if (quests.isAt('lost-bell', 'return')) quests.complete('lost-bell');
 * ```
 */
export class QuestLog {
  private readonly state: GameState<Record<string, QuestState>>;
  private checking = false;
  private dirty = false;

  /** @internal */
  constructor(private readonly rpg: Rpg) {
    this.state = rpg.game.state.scope<Record<string, QuestState>>('quest');
  }

  private get definitions(): QuestList {
    return this.rpg.config.quests ?? {};
  }

  private definition(quest: string, where: string): QuestDefinition {
    requireName(this.definitions, 'quest', quest, where);
    return this.definitions[quest]!;
  }

  /** Where a quest stands. */
  status(quest: QuestName): QuestStatus {
    return this.state.get(quest)?.status ?? 'none';
  }

  /** Step being played, `undefined` unless the quest is active. */
  step<Q extends QuestName>(quest: Q): QuestStepName<Q> | undefined {
    const now = this.state.get(quest);
    return now?.status === 'active' ? (this.stepOf(quest, now) as QuestStepName<Q>) : undefined;
  }

  /** `true` while the quest is at this step. */
  isAt<Q extends QuestName>(quest: Q, step: QuestStepName<Q>): boolean {
    return this.step(quest) === step;
  }

  /** The step saved, or the first one when an update of the game removed it. */
  private stepOf(quest: string, state: QuestState): string {
    const steps = Object.keys(this.definitions[quest]?.steps ?? {});
    return steps.includes(state.step) ? state.step : (steps[0] ?? state.step);
  }

  /** Quests started so far, the last started first. */
  list(status?: Exclude<QuestStatus, 'none'>): QuestEntry[] {
    return Object.entries(this.state.entries() as Record<string, QuestState>)
      .filter(([quest, s]) => quest in this.definitions && (!status || s.status === status))
      .sort(([, a], [, b]) => b.order - a.order)
      .map(([quest, s]) => {
        const definition = this.definitions[quest]!;
        const steps = Object.keys(definition.steps);
        const step = this.stepOf(quest, s);
        const done = s.status === 'completed' ? steps : steps.slice(0, steps.indexOf(step));
        return { ...s, quest: quest as QuestName, step, definition, done };
      });
  }

  /**
   * Starts a quest at its first step. A failed quest starts again; one that is active or completed
   * does not, and `false` is returned.
   */
  start(quest: QuestName): boolean {
    const definition = this.definition(quest, 'start()');
    const status = this.status(quest);
    if (status === 'active' || status === 'completed') return false;
    const step = Object.keys(definition.steps)[0]!;
    this.change(() => {
      this.state.set(quest, { status: 'active', step, order: this.lastOrder() + 1 });
      this.rpg.events.emit('quest-started', { quest, step });
    });
    return true;
  }

  private lastOrder(): number {
    const all = Object.values(this.state.entries() as Record<string, QuestState>);
    return Math.max(0, ...all.map((s) => s.order));
  }

  /**
   * Goes to the next step, or to `step` when it comes later. After the last step the quest is
   * completed. `false` when the quest is not active or is already past `step`.
   */
  advance<Q extends QuestName>(quest: Q, step?: QuestStepName<Q>): boolean {
    const { steps } = this.definition(quest, 'advance()');
    if (step !== undefined) requireName(steps, 'step', step, `advance("${quest}")`);
    const now = this.state.get(quest);
    if (now?.status !== 'active') return false;
    const names = Object.keys(steps);
    const at = names.indexOf(this.stepOf(quest, now));
    const to = step === undefined ? at + 1 : names.indexOf(step);
    if (to <= at) return false;
    if (to >= names.length) return this.complete(quest);
    this.change(() => {
      this.state.set(quest, { ...now, step: names[to]! });
      this.rpg.events.emit('quest-advanced', { quest, step: names[to]! });
    });
    return true;
  }

  /**
   * Completes an active quest and gives its reward. A quest is completed once, so its reward is
   * given once: `false` when it is not active.
   */
  complete(quest: QuestName): boolean {
    const { reward = {} } = this.definition(quest, 'complete()');
    const now = this.state.get(quest);
    if (now?.status !== 'active') return false;
    this.change(() => {
      const { rpg } = this;
      // Before the reward: a listener that completes it again finds it completed.
      this.state.set(quest, { ...now, status: 'completed' });
      if (reward.money) rpg.money += reward.money;
      for (const [item, count] of Object.entries(reward.items ?? {}))
        if (count) rpg.bag.add(item, count);
      const levelUps = reward.experience ? rpg.party.gainExperience(reward.experience) : [];
      rpg.events.emit('quest-completed', { quest, reward, levelUps });
    });
    return true;
  }

  /** Fails an active quest; `start` can begin it again. `false` when it is not active. */
  fail(quest: QuestName): boolean {
    this.definition(quest, 'fail()');
    const now = this.state.get(quest);
    if (now?.status !== 'active') return false;
    this.state.set(quest, { ...now, status: 'failed' });
    this.rpg.events.emit('quest-failed', { quest });
    return true;
  }

  /** Changes a quest and tells it, then lets the others react: events come in the order things happen. */
  private change(act: () => void): void {
    const outer = this.checking;
    this.checking = true;
    try {
      act();
    } finally {
      this.checking = outer;
    }
    this.check();
  }

  /** @internal Moves on the active quests whose step's condition holds. */
  check(): void {
    // Moving on changes the state, which asks for a check again: one loop does them all.
    this.dirty = true;
    if (this.checking) return;
    this.checking = true;
    try {
      while (this.dirty) {
        this.dirty = false;
        for (const { quest, step, definition } of this.list('active')) {
          const when = definition.steps[step]?.when;
          if (when && this.isAt(quest, step as never) && holds(when, this.rpg.context))
            this.advance(quest);
        }
      }
    } finally {
      this.checking = false;
    }
  }
}

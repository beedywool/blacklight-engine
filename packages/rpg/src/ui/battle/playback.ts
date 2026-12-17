import { reactive, shallowReactive, shallowRef } from 'vue';
import {
  applyModifiers,
  type Affinity,
  type RpgData,
  type StatModifiers,
  type StatusName,
} from '../../model/index';
import type { Battle, BattleEvent, BattleSide } from '../../battle/index';
import { nameOf, say, unitName } from './messages';

/** A unit as the screen shows it: behind the battle while events are still playing. */
export interface ShownUnit {
  id: string;
  name: string;
  side: BattleSide;
  actor: string | null;
  level: number;
  hp: number;
  mp: number;
  maxHp: number;
  maxMp: number;
  statuses: StatusName[];
  guarding: boolean;
  down: boolean;
  fled: boolean;
  /** What its figure does now. */
  pose: 'idle' | 'act' | 'hurt';
}

/** A number or word over a unit. */
export interface FloatingMark {
  id: number;
  unit: string;
  text: string;
  kind: 'damage' | 'critical' | 'heal' | 'mp' | 'note';
}

/** How long each event stays on screen, in ms at speed 1. Events left out show at once. */
const TIMES: Partial<Record<BattleEvent['type'], number>> = {
  phase: 900,
  action: 420,
  damage: 420,
  heal: 380,
  miss: 420,
  'no-effect': 420,
  status: 320,
  'status-resisted': 320,
  'status-ended': 160,
  skipped: 650,
  failed: 500,
  guard: 320,
  down: 260,
  'one-more': 800,
  defeated: 480,
  revived: 480,
  flee: 650,
  end: 350,
};
const MARK_TIME = 900;

const NOTES: Partial<Record<Affinity, 'weak' | 'resist'>> = { weak: 'weak', resist: 'resist' };

/**
 * Plays battle events on a reactive copy of the units, one after the other. The copy only follows
 * events, never the battle's state: in an online duel the battle is often ahead of the screen.
 */
export class Playback {
  readonly units: ShownUnit[];
  readonly marks: FloatingMark[] = shallowReactive([]);
  /** Line at the top of the screen. */
  readonly message = shallowRef('');
  /** Big word over everything (`ONE MORE`, a phase). */
  readonly banner = shallowRef('');
  readonly round = shallowRef(1);
  /** Unit whose turn is shown. */
  readonly active = shallowRef<string | null>(null);
  /** Units the current action touches. */
  readonly targets = shallowRef<readonly string[]>([]);
  private nextMark = 1;
  private readonly data: RpgData;
  private stopped = false;

  constructor(
    private readonly battle: Battle,
    private readonly options: {
      side: BattleSide;
      /** 2 is twice as fast; 0 or `Infinity` shows everything at once. */
      speed: () => number;
      onEvent?: (event: BattleEvent) => void | Promise<void>;
      /** Waits on another clock than the browser's (the game's). */
      wait?: (ms: number) => Promise<void>;
      /** Shows numbers somewhere else than in {@link marks}. */
      mark?: (unit: string, text: string, kind: FloatingMark['kind']) => void;
    },
  ) {
    this.data = battle.data;
    this.round.value = battle.state.round;
    this.units = reactive(
      battle.state.units.map<ShownUnit>((u) => {
        const { maxHp, maxMp = 0 } = battle.stats(u.id);
        return {
          id: u.id,
          name: unitName(this.data, u),
          side: u.side,
          actor: u.actor,
          level: u.level,
          hp: u.hp,
          mp: u.mp,
          maxHp,
          maxMp,
          statuses: u.statuses.map((s) => s.status),
          guarding: u.guarding,
          down: u.down,
          fled: u.fled,
          pose: 'idle',
        };
      }),
    );
  }

  unit(id: string): ShownUnit {
    return this.units.find((u) => u.id === id)!;
  }

  /** Shows events in order; resolves when the last one has been seen. */
  async play(events: readonly BattleEvent[]): Promise<void> {
    for (const event of events) {
      if (this.stopped) return;
      this.show(event);
      await this.options.onEvent?.(event);
      await this.wait(TIMES[event.type] ?? 0);
      if (event.type !== 'action') for (const unit of this.units) unit.pose = 'idle';
      if (event.type === 'one-more' || event.type === 'phase') this.banner.value = '';
    }
    for (const unit of this.units) unit.pose = 'idle';
    this.targets.value = [];
  }

  /** Waits `ms` at the player's battle speed. */
  wait(ms: number): Promise<void> {
    const speed = this.options.speed();
    const time = speed > 0 && Number.isFinite(speed) ? ms / speed : 0;
    if (time > 0 && this.options.wait) return this.options.wait(time);
    return time > 0 ? new Promise((resolve) => setTimeout(resolve, time)) : Promise.resolve();
  }

  /** Stops after the event being shown (the screen closed). */
  stop(): void {
    this.stopped = true;
  }

  mark(unit: string, text: string, kind: FloatingMark['kind']): void {
    if (this.options.mark) return this.options.mark(unit, text, kind);
    const mark = { id: this.nextMark++, unit, text, kind };
    this.marks.push(mark);
    setTimeout(() => {
      const index = this.marks.indexOf(mark);
      if (index >= 0) this.marks.splice(index, 1);
    }, MARK_TIME);
  }

  private limits(unit: ShownUnit): void {
    const modifiers = unit.statuses
      .map((s) => this.data.statuses[s]?.stats)
      .filter((m): m is StatModifiers => !!m);
    const { maxHp, maxMp = 0 } = applyModifiers(this.battle.unit(unit.id).base, modifiers);
    Object.assign(unit, {
      maxHp,
      maxMp,
      hp: Math.min(unit.hp, maxHp),
      mp: Math.min(unit.mp, maxMp),
    });
  }

  private show(event: BattleEvent): void {
    const unit = 'unit' in event ? this.unit(event.unit) : undefined;
    const name = unit?.name ?? '';
    switch (event.type) {
      case 'round':
        this.round.value = event.round;
        break;
      case 'phase':
        this.banner.value = say(event.side === this.options.side ? 'yourPhase' : 'theirPhase');
        for (const u of this.units) if (u.side === event.side) u.guarding = u.down = false;
        break;
      case 'turn':
        this.active.value = event.unit;
        unit!.guarding = unit!.down = false;
        this.message.value = '';
        break;
      case 'action': {
        this.active.value = event.unit;
        this.targets.value = event.targets;
        unit!.pose = 'act';
        const { action } = event;
        if (action.type === 'skill')
          this.message.value = say('uses', {
            name,
            what: nameOf(this.data, 'skills', action.skill),
          });
        else if (action.type === 'item')
          this.message.value = say('uses', { name, what: nameOf(this.data, 'items', action.item) });
        else this.message.value = say('attacks', { name });
        break;
      }
      case 'damage': {
        unit!.hp = event.hp;
        unit!.pose = 'hurt';
        this.mark(event.unit, String(event.amount), event.critical ? 'critical' : 'damage');
        const note = event.affinity && NOTES[event.affinity];
        if (note) this.mark(event.unit, say(note), 'note');
        break;
      }
      case 'heal':
        unit![event.resource] = event.value;
        if (event.amount > 0)
          this.mark(event.unit, `+${event.amount}`, event.resource === 'hp' ? 'heal' : 'mp');
        break;
      case 'spend':
        unit!.mp = event.mp;
        unit!.hp = event.hp;
        break;
      case 'miss':
        this.mark(event.unit, say('miss'), 'note');
        break;
      case 'no-effect':
        this.mark(event.unit, say(event.affinity), 'note');
        break;
      case 'status':
        if (!unit!.statuses.includes(event.status)) unit!.statuses.push(event.status);
        this.limits(unit!);
        this.mark(event.unit, nameOf(this.data, 'statuses', event.status), 'note');
        break;
      case 'status-resisted':
        this.mark(event.unit, say('resisted'), 'note');
        break;
      case 'status-ended':
        unit!.statuses = unit!.statuses.filter((s) => s !== event.status);
        this.limits(unit!);
        break;
      case 'skipped':
        this.message.value = say('skipped', {
          name,
          status: nameOf(this.data, 'statuses', event.status),
        });
        break;
      case 'failed':
        this.message.value = say('failed', { name });
        break;
      case 'guard':
        unit!.guarding = true;
        this.message.value = say('guards', { name });
        break;
      case 'down':
        unit!.down = true;
        break;
      case 'one-more':
        this.banner.value = say('oneMore');
        break;
      case 'defeated':
        Object.assign(unit!, { hp: 0, statuses: [], guarding: false, down: false });
        this.limits(unit!);
        this.message.value = say('falls', { name });
        break;
      case 'revived':
        unit!.hp = event.hp;
        this.mark(event.unit, `+${event.hp}`, 'heal');
        this.message.value = say('returns', { name });
        break;
      case 'flee':
        if (event.success && unit!.side === 'enemies') unit!.fled = true;
        this.message.value = say(event.success ? 'fled' : 'notFled');
        break;
      case 'end':
        this.active.value = null;
        this.message.value = '';
        break;
    }
  }
}

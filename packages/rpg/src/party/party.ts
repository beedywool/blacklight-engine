import { requireName } from '../model/define';
import {
  applyModifiers,
  type ActorDefinition,
  type ActorName,
  type ItemName,
  type PartyMember,
  type SkillName,
  type SlotName,
  type Stats,
} from '../model/index';
import type { Rpg } from '../rpg';
import { levelFor } from './levels';

/** A member who gained levels. */
export interface LevelUp {
  /** The member. */
  id: string;
  /** Level before. */
  from: number;
  /** Level now. */
  to: number;
  /** Skills learned on the way. */
  skills: SkillName[];
  /** Stats before, with equipment. */
  before: Stats;
  /** Stats now, with equipment. */
  after: Stats;
}

/** How {@link Party.join} makes a member. */
export interface JoinOptions {
  /** Its id in the party. @defaultValue the actor's name */
  id?: string;
  /** Its level. @defaultValue `1` */
  level?: number;
  /** Name given by the player. @defaultValue the actor's */
  name?: string;
}

/** Experience of a member on the way to the next level. */
export interface LevelProgress {
  /** Its level. */
  level: number;
  /** Gained since it reached this level. */
  gained: number;
  /** From this level to the next, 0 at the highest level. */
  needed: number;
}

/**
 * The members of the party: `rpg.party`. Members are plain data in `game.state`; change them
 * through this class, which keeps points under their maximum and writes new objects, so listeners
 * and snapshots see the change.
 *
 * @example
 * ```ts
 * const { party } = rpgOf(this.game);
 * party.join('tam', { level: 3 });
 * party.equip('tam', 'saber');
 * party.stats('tam').attack; // with the saber
 * ```
 */
export class Party {
  /** @internal */
  constructor(private readonly rpg: Rpg) {}

  /** Every member, in order. */
  get members(): readonly PartyMember[] {
    return this.rpg.store.get('party', []);
  }

  /** Members who fight: the first ones, up to `partySize`. */
  get active(): readonly PartyMember[] {
    return this.members.slice(0, this.rpg.config.partySize ?? 4);
  }

  /** A member by id, `undefined` when it is not in the party. */
  find(id: string): PartyMember | undefined {
    return this.members.find((m) => m.id === id);
  }

  /**
   * A member by id.
   *
   * @throws Error when it is not in the party.
   */
  member(id: string): PartyMember {
    const member = this.find(id);
    if (!member)
      throw new Error(
        `Nobody in the party has the id "${id}". Members: ${this.members.map((m) => m.id).join(', ') || 'none'}.`,
      );
    return member;
  }

  /** @internal A member as it joins: full points, the actor's equipment and the skills of its level. */
  create(actor: ActorName, options: JoinOptions = {}): PartyMember {
    requireName(this.rpg.data.actors, 'actor', actor, 'The party');
    const definition = this.rpg.data.actors[actor]!;
    const level = options.level ?? 1;
    const member: PartyMember = {
      id: options.id ?? actor,
      actor,
      ...(options.name !== undefined && { name: options.name }),
      level,
      experience: this.rpg.levels.experience(level),
      hp: 0,
      mp: 0,
      skills: learned(definition, 0, level),
      equipment: { ...definition.equipment },
      statuses: [],
    };
    const { maxHp, maxMp = 0 } = this.statsOf(member);
    return { ...member, hp: maxHp, mp: maxMp };
  }

  /**
   * Adds someone to the party. Returns the member, or the one already there with that id.
   */
  join(actor: ActorName, options: JoinOptions = {}): PartyMember {
    const there = this.find(options.id ?? actor);
    if (there) return there;
    const member = this.create(actor, options);
    this.rpg.store.set('party', [...this.members, member]);
    this.rpg.events.emit('joined', { id: member.id });
    return member;
  }

  /** Takes someone out of the party; what they wear goes back to the bag. */
  leave(id: string): void {
    const member = this.find(id);
    if (!member) return;
    for (const item of Object.values(member.equipment)) if (item) this.rpg.bag.add(item, 1);
    this.rpg.store.set(
      'party',
      this.members.filter((m) => m.id !== id),
    );
    this.rpg.events.emit('left', { id });
  }

  /** Moves a member to a place in the order, the first ones being those who fight. */
  move(id: string, to: number): void {
    const member = this.member(id);
    const rest = this.members.filter((m) => m !== member);
    rest.splice(Math.max(0, to), 0, member);
    this.rpg.store.set('party', rest);
  }

  /** Changes a member: `update('tam', { name: 'Captain' })`. Points stay between 0 and their maximum. */
  update(id: string, changes: Partial<Omit<PartyMember, 'id'>>): void {
    const next = { ...this.member(id), ...changes };
    const { maxHp, maxMp = 0 } = this.statsOf(next);
    next.hp = clampTo(next.hp, maxHp);
    next.mp = clampTo(next.mp, maxMp);
    this.rpg.store.set(
      'party',
      this.members.map((m) => (m.id === id ? next : m)),
    );
  }

  /** Name of a member: the player's, else the actor's. */
  nameOf(id: string): string {
    const member = this.member(id);
    return member.name ?? this.rpg.data.actors[member.actor]?.name ?? member.actor;
  }

  /** Stats at the member's level, without equipment. */
  baseStats(id: string): Stats {
    return this.baseOf(this.member(id));
  }

  /** Stats with equipment. */
  stats(id: string): Stats {
    return this.statsOf(this.member(id));
  }

  private baseOf(member: PartyMember): Stats {
    const actor = this.rpg.data.actors[member.actor];
    return actor ? this.rpg.levels.stats(actor, member.level) : { maxHp: 1 };
  }

  private statsOf(member: PartyMember): Stats {
    return applyModifiers(
      this.baseOf(member),
      Object.values(member.equipment).map(
        (item) => (item && this.rpg.data.items[item]?.equip?.stats) || {},
      ),
    );
  }

  /** Everything a member can do: the actor's skills, those learned, those of its equipment. */
  skills(id: string): SkillName[] {
    const member = this.member(id);
    const worn = Object.values(member.equipment).flatMap(
      (item) => (item && this.rpg.data.items[item]?.equip?.skills) || [],
    );
    return [
      ...new Set([
        ...(this.rpg.data.actors[member.actor]?.skills ?? []),
        ...member.skills,
        ...worn,
      ]),
    ];
  }

  /** Slots of the game: those its items go in, in the order of the definitions. */
  get slots(): SlotName[] {
    return [
      ...new Set(
        Object.values(this.rpg.data.items).flatMap((item) => (item.equip ? [item.equip.slot] : [])),
      ),
    ];
  }

  /** Whether a member can wear an item. */
  canEquip(id: string, item: ItemName): boolean {
    const equip = this.rpg.data.items[item]?.equip;
    return !!equip && (!equip.actors || equip.actors.includes(this.member(id).actor));
  }

  /** Stats a member would have with an item on, or with a slot emptied: for a menu to compare. */
  preview(id: string, change: { item: ItemName } | { remove: SlotName }): Stats {
    const member = this.member(id);
    const equipment = { ...member.equipment };
    if ('item' in change) {
      const slot = this.rpg.data.items[change.item]?.equip?.slot;
      if (slot !== undefined) equipment[slot] = change.item;
    } else delete equipment[change.remove];
    return this.statsOf({ ...member, equipment });
  }

  /**
   * Puts an item of the bag on a member; what was in the slot goes back to the bag. `false` when
   * the bag has none or the member cannot wear it.
   */
  equip(id: string, item: ItemName): boolean {
    if (!this.canEquip(id, item) || this.rpg.bag.count(item) === 0) return false;
    const { slot } = this.rpg.data.items[item]!.equip!;
    const before = this.member(id).equipment[slot];
    if (before === item || (before && this.rpg.bag.room(before) === 0)) return false;
    this.rpg.bag.take(item, 1);
    if (before) this.rpg.bag.add(before, 1);
    this.update(id, { equipment: { ...this.member(id).equipment, [slot]: item } });
    this.rpg.events.emit('equipped', { id, slot, item });
    return true;
  }

  /** Takes off what is in a slot, back to the bag. `false` when the slot is empty or the bag full. */
  unequip(id: string, slot: SlotName): boolean {
    const equipment = { ...this.member(id).equipment };
    const item = equipment[slot];
    if (!item || this.rpg.bag.room(item) === 0) return false;
    delete equipment[slot];
    this.rpg.bag.add(item, 1);
    this.update(id, { equipment });
    this.rpg.events.emit('equipped', { id, slot, item: undefined });
    return true;
  }

  /** Experience on the way to the next level. */
  progress(id: string): LevelProgress {
    const { level, experience } = this.member(id);
    const { max, experience: total } = this.rpg.levels;
    const from = total(level);
    return {
      level,
      gained: Math.max(0, experience - from),
      needed: level >= max ? 0 : total(level + 1) - from,
    };
  }

  /**
   * Gives experience to each of these members (by default the active ones still standing), the full
   * amount each. Members who gain a level keep their wounds: their points rise by what the maximum
   * gained.
   */
  gainExperience(amount: number, ids?: readonly string[]): LevelUp[] {
    const who = ids ?? this.active.filter((m) => m.hp > 0).map((m) => m.id);
    const ups: LevelUp[] = [];
    const { levels } = this.rpg;
    for (const id of who) {
      const member = this.find(id);
      if (!member) continue;
      const experience = Math.min(
        levels.experience(levels.max),
        member.experience + Math.max(0, Math.floor(amount)),
      );
      const level = levelFor(levels, experience, member.level);
      const before = this.statsOf(member);
      const skills = learned(this.rpg.data.actors[member.actor], member.level, level).filter(
        (skill) => !this.skills(id).includes(skill),
      );
      const after = this.statsOf({ ...member, level });
      this.update(id, {
        experience,
        level,
        skills: [...member.skills, ...skills],
        hp: member.hp > 0 ? member.hp + after.maxHp - before.maxHp : 0,
        mp: member.mp + (after.maxMp ?? 0) - (before.maxMp ?? 0),
      });
      if (level > member.level) {
        const up: LevelUp = { id, from: member.level, to: level, skills, before, after };
        ups.push(up);
        this.rpg.events.emit('level-up', up);
      }
    }
    return ups;
  }

  /** Everyone gets all their points back, the fallen included, and loses their statuses. */
  restore(): void {
    for (const { id } of this.members) {
      const { maxHp, maxMp = 0 } = this.stats(id);
      this.update(id, { hp: maxHp, mp: maxMp, statuses: [] });
    }
  }
}

const clampTo = (value: number, max: number) => Math.max(0, Math.min(max, Math.floor(value)));

/** Skills learned after level `from`, up to level `to`. */
function learned(actor: ActorDefinition | undefined, from: number, to: number): SkillName[] {
  return (actor?.learns ?? [])
    .filter((l) => l.level > from && l.level <= to)
    .sort((a, b) => a.level - b.level)
    .map((l) => l.skill);
}

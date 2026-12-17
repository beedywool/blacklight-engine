import { requireName } from '../model/define';
import type { ItemDefinition, ItemName, PartyMember } from '../model/index';
import type { Rpg } from '../rpg';
import { applyUse, type UseOutcome } from './use';

/** A pile of one item in the bag. */
export interface BagEntry {
  /** The item. */
  item: ItemName;
  /** How many. */
  count: number;
  /** Its definition. */
  definition: ItemDefinition;
}

/** Why an item was not used. */
export type UseRefusal =
  /** The bag has none. */
  | 'none'
  /** It has no use outside a battle. */
  | 'not-usable'
  /** It is for one member and none was given, or that one is not in the party. */
  | 'target-needed'
  /** It would change nothing; the item is kept. */
  | 'no-effect';

/** Result of {@link Bag.use}. */
export type UseResult =
  | {
      /** It was used. */
      used: true;
      /** What it did to each member. */
      outcomes: UseOutcome[];
    }
  | {
      /** It was not used, and is still in the bag. */
      used: false;
      /** Why. */
      reason: UseRefusal;
    };

/**
 * What the party carries: `rpg.bag`. Worn equipment is not in it. Piles keep the order in which
 * items were first found.
 *
 * @example
 * ```ts
 * const { bag } = rpgOf(this.game);
 * bag.add('potion', 3);
 * if (bag.has('rope')) this.openCliff();
 * bag.use('potion', 'noor');
 * ```
 */
export class Bag {
  /** @internal */
  constructor(private readonly rpg: Rpg) {}

  private get piles(): Partial<Record<string, number>> {
    return this.rpg.store.get('bag', {});
  }

  /** How many of an item it holds. */
  count(item: ItemName): number {
    return this.piles[item] ?? 0;
  }

  /** `true` when it holds at least `count` of an item. */
  has(item: ItemName, count = 1): boolean {
    return this.count(item) >= count;
  }

  /** How many more of an item it can take. */
  room(item: ItemName): number {
    requireName(this.rpg.data.items, 'item', item, 'The bag');
    return Math.max(0, (this.rpg.data.items[item]!.stack ?? 99) - this.count(item));
  }

  /** Piles of the bag, with their definitions. Items an update of the game removed are left out. */
  entries(): BagEntry[] {
    return Object.entries(this.piles).flatMap(([item, count]) => {
      const definition = this.rpg.data.items[item];
      return definition && count ? [{ item: item as ItemName, count, definition }] : [];
    });
  }

  /** Puts items in. Returns how many went in: fewer than asked when the pile is full. */
  add(item: ItemName, count = 1): number {
    const added = Math.min(Math.max(0, Math.floor(count)), this.room(item));
    if (added === 0) return 0;
    this.rpg.store.set('bag', { ...this.piles, [item]: this.count(item) + added });
    this.rpg.events.emit('item', { item, change: added, count: this.count(item) });
    return added;
  }

  /** Takes items out, all of them or none. `false` when it holds fewer than `count`. */
  take(item: ItemName, count = 1): boolean {
    requireName(this.rpg.data.items, 'item', item, 'The bag');
    if (count <= 0) return true;
    if (!this.has(item, count)) return false;
    const next = { ...this.piles };
    const left = this.count(item) - count;
    if (left > 0) next[item] = left;
    else delete next[item];
    this.rpg.store.set('bag', next);
    this.rpg.events.emit('item', { item, change: -count, count: left });
    return true;
  }

  /** Whether an item can be used outside a battle. */
  usable(item: ItemName): boolean {
    const use = this.rpg.data.items[item]?.use;
    return !!use && use.where !== 'battle' && !/enem/.test(use.target);
  }

  /** `true` when using the item needs one member to be picked. */
  needsMember(item: ItemName): boolean {
    return this.rpg.data.items[item]?.use?.target !== 'all-allies';
  }

  /** Members an item would do something to. */
  targets(item: ItemName): PartyMember[] {
    const use = this.rpg.data.items[item]?.use;
    if (!use || !this.usable(item)) return [];
    const { data, party } = this.rpg;
    return party.members.filter((m) => applyUse(data, use, m, party.stats(m.id)));
  }

  /**
   * Uses an item outside a battle, on one member or on everyone, by its target rule. Nothing is
   * spent when it would have no effect. Key items and those with `keep` stay in the bag.
   */
  use(item: ItemName, member?: string): UseResult {
    const definition = this.rpg.data.items[item];
    if (!this.has(item)) return { used: false, reason: 'none' };
    if (!definition?.use || !this.usable(item)) return { used: false, reason: 'not-usable' };
    const { party, data } = this.rpg;
    const one = this.needsMember(item);
    const target = member === undefined ? undefined : party.find(member);
    if (one && !target) return { used: false, reason: 'target-needed' };
    const outcomes: UseOutcome[] = [];
    for (const before of one ? [target!] : party.members) {
      const after = applyUse(data, definition.use, before, party.stats(before.id));
      if (!after) continue;
      party.update(before.id, { hp: after.hp, mp: after.mp, statuses: after.statuses });
      outcomes.push({
        id: before.id,
        hp: after.hp - before.hp,
        mp: after.mp - before.mp,
        cured: before.statuses
          .filter((s) => !after.statuses.some((other) => other.status === s.status))
          .map((s) => s.status),
      });
    }
    if (outcomes.length === 0) return { used: false, reason: 'no-effect' };
    if (!definition.key && !definition.use.keep) this.take(item, 1);
    this.rpg.events.emit('used', { item, outcomes });
    return { used: true, outcomes };
  }
}

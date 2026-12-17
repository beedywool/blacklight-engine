import type { GameState } from '@blacklight/core';
import { requireName } from '../model/define';
import type { ItemDefinition, ItemName, RpgData, ShopName } from '../model/index';
import { holds, type Condition } from '../quests/condition';
import type { Rpg } from '../rpg';

/** An item on the shelf, when its name alone is not enough. */
export interface ShopOffer {
  /** The item. */
  item: ItemName;
  /** Its price here. @defaultValue the item's `price` */
  price?: number;
  /** How many the shop has in the whole game. @defaultValue no limit */
  stock?: number;
  /** When it is for sale. */
  when?: Condition;
}

/** A shop. */
export interface ShopDefinition {
  /** Name over the shelf. @defaultValue `rpg.shops.<shop>.name` in the locale files, else the id */
  name?: string;
  /** What it sells, in order. */
  sells: (ItemName | ShopOffer)[];
  /** Whether it buys the party's items. @defaultValue `true` */
  buys?: boolean;
  /** Percent of an item's price it pays. @defaultValue `50` */
  pays?: number;
}

/**
 * Shops of the game, by name.
 *
 * @example
 * ```ts
 * import { defineShops } from '@blacklight/rpg';
 *
 * export const shops = defineShops({
 *   smithy: {
 *     name: 'The smithy',
 *     sells: ['saber', { item: 'old-shield', price: 40, stock: 1 }],
 *   },
 * });
 * ```
 */
export function defineShops<const K extends string>(
  shops: Record<K, ShopDefinition>,
): Readonly<Record<K, ShopDefinition>> {
  return shops;
}

/** Throws when a shop sells something nobody defined, or for no price. */
export function checkShops(shops: Readonly<Record<string, ShopDefinition>>, data: RpgData): void {
  for (const [name, shop] of Object.entries(shops))
    for (const offer of shop.sells) {
      const { item, price } = typeof offer === 'string' ? { item: offer } : (offer as ShopOffer);
      requireName(data.items, 'item', item, `The shop "${name}"`);
      if (price === undefined && data.items[item]!.price === undefined)
        throw new Error(
          `The shop "${name}" sells "${item}", which has no price: give the item a \`price\`, or write \`{ item: '${item}', price: 10 }\` in \`sells\`.`,
        );
    }
}

/** Something a shop has for sale now. */
export interface ShelfEntry {
  /** The item. */
  item: ItemName;
  /** Its definition. */
  definition: ItemDefinition;
  /** Price of one. */
  price: number;
  /** How many are left, `Infinity` without a limit. */
  stock: number;
}

/** Why something was not bought or sold. */
export type TradeRefusal = 'not-for-sale' | 'sold-out' | 'money' | 'bag-full' | 'none';

/** Result of buying or selling. */
export type TradeResult =
  | {
      /** It is done. */
      done: true;
      /** Money paid or received. */
      total: number;
    }
  | {
      /** Nothing changed. */
      done: false;
      /** Why. */
      reason: TradeRefusal;
    };

/**
 * A shop of the game: `rpg.shop('smithy')`. It is what the shop screen shows; use it for a counter
 * of your own.
 *
 * @example
 * ```ts
 * const smithy = rpgOf(this.game).shop('smithy');
 * const result = smithy.buy('saber');
 * if (!result.done && result.reason === 'money') this.say('Come back with more.');
 * ```
 */
export class Shop {
  /** Its definition. */
  readonly definition: ShopDefinition;
  private readonly sold: GameState<Record<string, number>>;

  /** @internal */
  constructor(
    private readonly rpg: Rpg,
    /** Its name. */
    readonly name: ShopName,
  ) {
    const shops = rpg.config.shops ?? {};
    requireName(shops, 'shop', name, 'shop()');
    this.definition = shops[name]!;
    this.sold = rpg.game.state.scope<Record<string, number>>(`shop:${name}`);
  }

  /** What is for sale now, sold-out items included. */
  shelf(): ShelfEntry[] {
    return this.definition.sells.flatMap((entry) => {
      const offer: ShopOffer = typeof entry === 'string' ? { item: entry } : (entry as ShopOffer);
      if (!holds(offer.when, this.rpg.context)) return [];
      const definition = this.rpg.data.items[offer.item]!;
      return [
        {
          item: offer.item,
          definition,
          price: offer.price ?? definition.price ?? 0,
          stock:
            offer.stock === undefined
              ? Infinity
              : Math.max(0, offer.stock - this.sold.get(offer.item, 0)),
        },
      ];
    });
  }

  /** How many of an item the party can buy now: money, stock and room in the bag. */
  affordable(item: ItemName): number {
    const entry = this.shelf().find((e) => e.item === item);
    if (!entry) return 0;
    const byMoney = entry.price > 0 ? Math.floor(this.rpg.money / entry.price) : Infinity;
    return Math.min(byMoney, entry.stock, this.rpg.bag.room(item));
  }

  /** Buys items, all of them or none. */
  buy(item: ItemName, count = 1): TradeResult {
    const entry = this.shelf().find((e) => e.item === item);
    const refuse = (reason: TradeRefusal): TradeResult => ({ done: false, reason });
    if (!entry || count < 1) return refuse('not-for-sale');
    if (entry.stock < count) return refuse('sold-out');
    if (this.rpg.money < entry.price * count) return refuse('money');
    if (this.rpg.bag.room(item) < count) return refuse('bag-full');
    const total = entry.price * count;
    this.rpg.money -= total;
    if (entry.stock !== Infinity) this.sold.set(item, this.sold.get(item, 0) + count);
    this.rpg.bag.add(item, count);
    return { done: true, total };
  }

  /** What the shop pays for one of an item, 0 when it does not want it. */
  offerFor(item: ItemName): number {
    const definition = this.rpg.data.items[item];
    if (!definition || definition.key || this.definition.buys === false) return 0;
    return Math.floor(((definition.price ?? 0) * (this.definition.pays ?? 50)) / 100);
  }

  /** Sells items of the bag, all of them or none. */
  sell(item: ItemName, count = 1): TradeResult {
    const price = this.offerFor(item);
    if (price === 0 || count < 1) return { done: false, reason: 'not-for-sale' };
    if (!this.rpg.bag.take(item, count)) return { done: false, reason: 'none' };
    this.rpg.money += price * count;
    return { done: true, total: price * count };
  }
}

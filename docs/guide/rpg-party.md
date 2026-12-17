# Party, bag and shops

<LiveExample src="rpg/party" hint="Enter opens the shop, Escape the menu, X gives experience. Or tap the words." />

## Members

`defineActors` describes who can join: stats at level 1, what each level adds, the skills learned on the way, what they wear at first.

```ts
export const actors = defineActors({
  noor: {
    name: 'Noor',
    stats: { maxHp: 40, maxMp: 10, attack: 12, defense: 8, magic: 9, speed: 10 },
    growth: { maxHp: 6, maxMp: 2, attack: 2, defense: 1, magic: 1.5 },
    learns: [{ level: 3, skill: 'ember' }],
    equipment: { weapon: 'stick' },
  },
});
```

`rpg.party.members` are those who joined, in order; the first `partySize` are `active` and fight. A member is what the save holds: level, experience, hit points, equipment. The rest is computed from the definition, so a change of balance applies to saved games.

```ts
const { party } = rpgOf(this.game);

party.join('bram', { level: 3 });
party.stats('bram'); // with equipment and statuses
party.skills('bram'); // of the actor, learned, and from equipment
party.equip('bram', 'saber'); // what was worn goes back to the bag
party.update('bram', { hp: 10 });
party.restore(); // everyone: hit points, magic points, statuses
```

## Levels

Level `n` takes `10 × n × (n − 1)` experience in total: 20 for level 2, 60 for level 3. Each standing active member receives the full amount of a battle or a quest, not a share. A level gained adds the new hit points to the current ones, so it never leaves a member more hurt in proportion.

```ts
levels: {
  max: 30,
  experience: (level) => 25 * (level - 1) ** 2,
},
```

`levels.stats(actor, level)` replaces the growth altogether, for tables or curves of your own.

## Items and the bag

An [item](./rpg-battle) with `use` has effects, in battle or from the menu (`where: 'battle'` or `'menu'` keeps it to one). With `equip` it can be worn: a slot and the stats it changes. `actors` in `equip` limits who can. A `key` item is never sold or used up.

```ts
const { bag } = rpgOf(this.game);

bag.add('potion', 3); // how many went in: a pile holds `stack`, 99 by default
bag.take('potion', 2); // all or none
bag.use('potion', 'noor'); // { ok, outcomes } or { ok: false, reason }
```

The slots are the ones your items name: add an item with `slot: 'boots'`, and the equipment page has boots.

## Battles

`startBattle` in a [script](./rpg-events#scripts) does everything. From code, `createBattle` takes the active party and its bag, and `applyBattle` writes the result back: hit points, statuses, items used, then money, items and experience when it was won.

```ts
const rpg = rpgOf(this.game);
const battle = rpg.createBattle(['moth', 'moth']);
const { levelUps } = rpg.applyBattle(await playBattle(this, battle));
```

## Shops

```ts
export const shops = defineShops({
  smithy: {
    name: 'The smithy',
    sells: [
      'potion',
      { item: 'saber', price: 80, stock: 1 },
      { item: 'lantern', when: { quests: { 'lost-bell': 'completed' } } },
    ],
    pays: 40,
  },
});
```

A name sells at the item's `price`. `stock` is for the whole game, and the save remembers what is left. `when` is a [condition](./rpg-quests#conditions). A shop buys what has a price at `pays` percent of it, 50 by default; `buys: false` only sells. Open one with `shop` on an `Npc`, `openShop('smithy')` in a script, or `ui.push(ShopScreen, { shop: 'smithy' })`.

## Limits

- A member is known by its actor's name. To have the same actor twice, give the second an id: `party.join('guard', { id: 'guard-2' })`.
- What does not fit in a pile is lost when it comes from a battle or a quest. A chest stays closed instead.
- There is one bag for the party, without weight or places.

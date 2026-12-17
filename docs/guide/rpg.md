# RPG kit

`@blacklight/rpg` adds what a role-playing game needs on top of the engine: maps with people, chests and doors, scripts, a party with levels and equipment, a bag, shops, quests, and the windows for all of it. Battles have [their own pages](./rpg-battle). Every part can be used alone; this page joins them, and the [`rpg` template](./templates#rpg) is a whole game made with it.

```sh
pnpm blacklight add @blacklight/rpg
pnpm blacklight add @blacklight/ui
```

## Content and progress

The content of the game is data in your code: items, actors, quests, shops, scripts. Each `define…` function keeps the names for the types and checks what it can when the game starts, so a quest that rewards an item nobody defined fails at once, with the closest name in the message. What the player did is elsewhere, in [`game.state`](./game-state). A save holds only progress: change the price of a potion, and players who load an old save see the new price.

```ts
// data/rpg.ts
import type { Game } from '@blacklight/core';
import { defineActors, defineItems, defineRpg, setupRpg, type RpgConfig } from '@blacklight/rpg';
import { rpgScreens } from '@blacklight/rpg/ui';
import '@blacklight/rpg/style.css';
import { quests } from './quests';
import { scripts } from './scripts';
import { shops } from './shops';

const items = defineItems({
  potion: {
    name: 'Potion',
    price: 10,
    use: { target: 'ally', effects: [{ type: 'heal', amount: 30 }] },
  },
});
const actors = defineActors({
  noor: { name: 'Noor', stats: { maxHp: 40, attack: 12, defense: 8, speed: 10 } },
});

export const config: RpgConfig = {
  data: defineRpg({ items, actors }),
  quests,
  shops,
  scripts,
  start: { party: ['noor'], money: 50, items: { potion: 2 }, map: 'village' },
  screens: rpgScreens,
};
export const rpgFor = (game: Game) => setupRpg(game, config);
```

`setupRpg` gives the game its RPG once and returns the same one afterwards; every scene can call it. A title screen starts with it:

```ts
void rpgFor(this.game).newGame(); // forgets the progress, then goes to start.map
this.ui.push(SaveScreen, { mode: 'load' }); // a loaded save goes to the map and cell it was made at
```

| Field of the config | Default                   | Meaning                                                                        |
| ------------------- | ------------------------- | ------------------------------------------------------------------------------ |
| `data`              | required                  | What `defineRpg` returns: items, skills, actors, enemies…                      |
| `quests`            | none                      | [Quests](./rpg-quests).                                                        |
| `shops`             | none                      | [Shops](./rpg-party#shops).                                                    |
| `scripts`           | none                      | [Scripts](./rpg-events#scripts) that every map can use.                        |
| `speakers`          | none                      | Name, color and portrait of the people who speak.                              |
| `start`             | empty                     | Party, money and items of a new game, its first `map` and `spawn`.             |
| `levels`            | 99 levels                 | [How members grow](./rpg-party#levels).                                        |
| `partySize`         | `4`                       | Members who fight; the others wait in the menu.                                |
| `battle`            | face to face              | Options of `playBattle` for every battle: `view`, `images`, `speed`…           |
| `gameOver`          | none                      | Scene after a lost battle. Without it, the party gets up with 1 hit point.     |
| `saveAnywhere`      | `true`                    | The party menu has a page to save on. Turn it off for a game with save points. |
| `screens`           | none: texts are not shown | The windows: `rpgScreens`, or [your own](./rpg-screens#your-own-windows).      |

## A map

A map is a scene and a [`.tilemap.json`](./tilemaps). `startMap` shows it, places the hero at the spawn it came for, and brings the events of its object layers to life.

```ts
// scenes/village/village.scene.ts
import { Scene } from '@blacklight/core';
import { startMap, type MapParams } from '@blacklight/rpg';
import Hero from '@objects/hero/hero.object';
import { config } from '../../data/rpg';
import map from './village.tilemap.json';

export default class Village extends Scene<MapParams> {
  static override assets = ['@assets/tiles.png'];
  static override layers = ['ground', 'actors'];
  static override layerSort = { actors: 'y' as const };

  override create(params: MapParams) {
    startMap(this, { map, hero: Hero, params, rpg: config });
  }
}
```

The hero is an object of the game with two behaviors: one that walks on the grid, one that uses what is in front.

```ts
export default class Hero extends Sprite {
  static override animations = anims;
  static override behaviors = [rpgBehaviors.hero({ speed: 5 }), behaviors.interactor()];
}
```

Give the `interact` action the same keys as `confirm`, so that one button talks and turns the page:

```ts
// game.config.ts
input: { actions: { interact: ['Enter', 'Space', 'KeyE', 'Pad:A'] } },
```

<LiveExample src="rpg/village" hint="Arrows walk, Enter talks and opens, Escape is the menu. Tapping works too." />

## Names

Register your names once, and scripts, `rpg.bag` and `rpg.quests` refuse a misspelled one. For quests, register the list itself: the steps are then checked too.

```ts
declare module '@blacklight/rpg' {
  interface RpgRegister {
    items: keyof typeof items;
    actors: keyof typeof actors;
    shops: keyof typeof shops;
    quests: typeof quests;
  }
}
```

## From anywhere

`rpgOf(game)` finds the RPG again. `rpg.money`, `rpg.bag`, `rpg.party` and `rpg.quests` read and change the progress, and `rpg.events` tells what happened. Achievements, sounds and statistics listen there, without a line in the scripts.

```ts
const rpg = rpgOf(this.game);
this.listen(rpg.events, 'quest-completed', ({ quest }) => this.audio.play('fanfare'));
```

| Event                                                                | When                                                     |
| -------------------------------------------------------------------- | -------------------------------------------------------- |
| `item`                                                               | The bag changed: `item`, `change`, `count`.              |
| `used`, `equipped`                                                   | An item was used outside a battle; something was put on. |
| `joined`, `left`, `level-up`                                         | The party changed.                                       |
| `battle`                                                             | The result of a battle was written to the party.         |
| `quest-started`, `quest-advanced`, `quest-completed`, `quest-failed` | A quest changed.                                         |

The kit keeps its values in `game.state` under `rpg:`, `quest:`, `event:` and `shop:`. They are saved, they go back with a [snapshot](./snapshots), and your own names cannot collide with them.

## Limits

- Scripts and windows are for one player on one machine. A map with scripts is not meant for [rollback netcode](./networking-determinism): the windows wait for a player, and a script cannot go back to its middle.
- A map has one hero. The rest of the party does not walk behind.
- The place of the hero is saved as a cell, so a save made between two cells resumes on the one it was going to.

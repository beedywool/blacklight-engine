# RPG screens

`@blacklight/rpg/ui` holds the windows of the kit, made with `@blacklight/ui`: its focus, its dialogue, its theme. They work with a gamepad, a keyboard, a mouse or a finger, and read from a 360 px wide phone to a TV. Give them to the kit with `screens: rpgScreens`, and import the styles once.

```ts
import { rpgScreens } from '@blacklight/rpg/ui';
import '@blacklight/rpg/style.css';
```

| Window          | Opened by                                  | What it shows                                                                                                         |
| --------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Message window  | `say`, `choose`, `story`, signs, chests    | Name plate, portrait, typewriter, answers.                                                                            |
| `PartyMenu`     | `menu`, else `pause`; a button on touch    | Items, equipment with what each would change, party and order, journal, save. `L1` and `R1`, or Q and E, change page. |
| `ShopScreen`    | `shop` of an `Npc`, `openShop`             | Buy and sell, how many are owned, what a piece would change for each member.                                          |
| `SaveScreen`    | `SavePoint`, `openSave`, your title screen | The slots with picture, place, party and date. `mode: 'load'` loads; overwriting and deleting ask first.              |
| `JournalScreen` | your code                                  | The journal alone.                                                                                                    |

Each is a screen like any other: `this.ui.push(SaveScreen, { mode: 'load' })`. The number of slots is `save.slots` in `game.config.ts`. The place written on a slot is the property `title` of the map file, which can be a translation key.

`menu` is an action you may add to the [input config](./input) to keep `pause` for something else. `startMap(this, { menu: false })` leaves the menu to you.

## Texts

Texts of `say`, signs and definitions can be keys of [your catalogs](./ui-localization). The kit's own words are in the catalogs under `rpg.kit`, with English as a default, and the names of your definitions are read at `rpg.items.potion.name`, `rpg.actors.noor.name`, `rpg.quests.lost-bell.steps.find` and so on, when there is an entry. A catalog can translate the game without a change in the code. `name` is optional in every definition: a game whose names are all in its catalogs leaves it out, and a name found nowhere shows as the id. [`templates/rpg`](./templates#rpg) is written that way.

```json
{
  "rpg": {
    "kit": { "money": "{amount} pièces", "buy": "Acheter" },
    "items": { "potion": { "name": "Potion", "description": "Rend 30 PV." } },
    "quests": { "lost-bell": { "name": "La cloche perdue" } }
  }
}
```

`RPG_MESSAGES` has every key of the kit with its English text.

## Portraits

`portrait: 'orla calm'` shows the image `orla-calm` of `assets/`, or `orla` when there is none. Set one for everything a person says in `speakers`:

```ts
speakers: { orla: { name: 'Orla', color: '#c99be0', portrait: 'orla' } },
```

## Look

The windows use the variables of the [theme](./ui-style). Classes start with `rpgk-`; write your rules with two classes, as in `.rpgk .rpgk-row`, to win over the reset of `@blacklight/ui`.

## Your own windows

`screens` is an object of functions. Replace one and keep the rest:

```ts
screens: {
  ...rpgScreens,
  shop: async (scene, rpg, shop) => void (await scene.ui.push(MyShop, { shop }).result),
},
```

In the component, `useRpg()` returns the RPG and `read`, which computes a value again each time the state changes:

```vue
<script setup lang="ts">
import { useRpg } from '@blacklight/rpg/ui';

const { rpg, read } = useRpg();
const money = read(() => rpg.money);
</script>

<template>
  <p>{{ money }}</p>
</template>
```

## Limits

- The battle screens have [their own options](./rpg-battle) and styles.
- The windows cover the whole screen. With several players on one screen they belong to all of them.
- `@blacklight/ui` has a save screen and a dialogue box of its own, sized for a 1920 px wide stage. The kit's are separate so that they read on a phone.

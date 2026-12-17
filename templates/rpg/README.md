# Where the Wind Sleeps (role-playing game)

A Blacklight Engine template: a short top-down RPG with a beginning and an end. Two towns, a lit
cave, a quest, shops, chests, a party of three, a face-to-face battle and a tactics battle on an
isometric map, in English and French.

```sh
pnpm install
pnpm dev
```

| Where                 | What                                                                                            |
| --------------------- | ----------------------------------------------------------------------------------------------- |
| `data/content.ts`     | Items, skills, enemies, shops, levels and the quest, as numbers                                 |
| `data/scripts.ts`     | What happens when the hero talks to someone or touches something; the flags the story remembers |
| `data/rpg.ts`         | The config that joins them, for `@blacklight/rpg`                                               |
| `locales/`            | Every text: names, lines, battle messages, menus. `pnpm blacklight i18n check` compares the two |
| `scenes/thistledown`  | The first town. People, signs, chests and doors are objects of its `.tilemap.json`              |
| `scenes/cairnmouth`   | The second town: the shop and the first lamp to save at                                         |
| `scenes/hollow`       | The cave: the same kind of map, with `@blacklight/lights`                                       |
| `scenes/throat`       | The last battle: an isometric map whose tiles are the board                                     |
| `scenes/map-scene.ts` | What the three maps share                                                                       |
| `objects/`            | The hero, the people, the creatures, lamps and crystals                                         |
| `ui/`                 | The title screen, and the colors of the kit's windows (`theme.css`)                             |
| `assets/`             | Placeholder portraits, battlers, tiles, sounds and music                                        |

Arrows or a stick walk, Enter or A talks and confirms, Escape or Start opens the menu. On a touch
screen, a tap walks to a place or to someone and uses it.

The game saves at lamps only: set `saveAnywhere` to `true` in `data/rpg.ts` to save from the menu too. A lost
battle brings the party back on its feet: there is no game over screen. The title switches the
language and the sound; there is no settings screen.

The placeholder art, sounds, music and maps are generated (`node e2e/fixtures/generate-rpg-assets.mjs`
in the engine repository) and are CC0.

import type { Game } from '@blacklight/core';
import { setupRpg, type Rpg, type RpgConfig } from '@blacklight/rpg';
import { rpgScreens } from '@blacklight/rpg/ui';
import '@blacklight/rpg/style.css';
import '@ui/theme.css';
import { data, quests, shops } from './content';
import { scripts } from './scripts';

const config: RpgConfig = {
  data,
  quests,
  shops,
  scripts,
  // Names are in locales/, under `speakers`. 'ilka face' is the image ilka-face.png.
  speakers: {
    ilka: { color: '#f0b95a', portrait: 'ilka face' },
    osk: { color: '#9cc08a', portrait: 'osk face' },
    nim: { color: '#c3a8ee', portrait: 'nim face' },
    haskel: { color: '#e0aed6', portrait: 'haskel face' },
    jory: { color: '#e8cb7f', portrait: 'jory face' },
    sela: { color: '#8fd4c1', portrait: 'sela face' },
    hush: { color: '#a99bd8' },
  },
  start: { party: ['ilka'], money: 40, items: { tonic: 1 }, map: 'thistledown' },
  // The lamps are where one saves.
  saveAnywhere: false,
  screens: rpgScreens,
};

/** The RPG of the game: the same one in every scene. */
export function rpgFor(game: Game): Rpg {
  return setupRpg(game, {
    ...config,
    battle: { images: battlers(game), background: ground(game) },
  });
}

const picture = (game: Game, name: string) => game.assets.url(`assets/battlers/${name}.png`)!;
/** Pictures of the battle screen: assets/battlers/<actor or enemy>.png. */
const battlers = (game: Game) =>
  Object.fromEntries(
    [...Object.keys(data.actors), ...Object.keys(data.enemies)].map((n) => [n, picture(game, n)]),
  );
const ground = (game: Game) => `url("${picture(game, 'cavern')}") center / cover`;

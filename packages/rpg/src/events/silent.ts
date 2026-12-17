import type { RpgScreens } from './screens';

const done = () => Promise.resolve();

/** Windows of a game that has none: nothing is shown, and the first answer is taken. */
export const silentScreens: RpgScreens = {
  open: (scene) => ({
    block: (on) => {
      scene.game.input.blocked = on;
    },
    say: done,
    notice: done,
    choose: (_choices, cancel = 0) => Promise.resolve(cancel),
    story: done,
    fade: () => {},
    cancel: () => {},
  }),
  battle: () =>
    Promise.reject(
      new Error(
        'startBattle needs windows to show a battle: add `screens: rpgScreens` (from @blacklight/rpg/ui) to the config of setupRpg().',
      ),
    ),
  shop: done,
  menu: done,
  save: done,
};

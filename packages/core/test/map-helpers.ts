import { Texture } from 'pixi.js';
import type { SaveManager } from '../src/save/manager';
import type { Scene } from '../src/scene';
import { GameState } from '../src/state';
import { testScene } from './helpers';

/** {@link testScene} whose maps load without images, with a `game.state`. */
export function mapScene<S extends Scene<never>>(SceneClass?: new () => S) {
  const scene = testScene<S>(SceneClass);
  const save = { data: {} } as unknown as SaveManager;
  Object.assign(scene.game, {
    assets: { find: (key: string) => [key], texture: () => Texture.EMPTY },
    save,
    state: new GameState(save),
    audio: { updateListener: () => {} },
  });
  return scene;
}

/** Holds actions down for player 1. */
export function hold(scene: Scene<never>, ...codes: string[]): void {
  for (const code of codes) scene.game.input.keyDown(code);
}

/** Releases keys of player 1. */
export function release(scene: Scene<never>, ...codes: string[]): void {
  for (const code of codes) scene.game.input.keyUp(code);
}

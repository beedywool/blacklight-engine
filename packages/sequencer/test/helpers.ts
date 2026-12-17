import { resolveAnimations, gridSheet, Sprite, type Scene } from '@blacklight/core';
import { testScene } from '../../core/test/helpers';

export const DT = 1 / 60;

/** A scene without renderer whose audio writes down what is asked of it. */
export function scene() {
  const s = testScene();
  const log: string[] = [];
  const handle = (key: string) => ({
    key,
    ended: Promise.resolve(),
    stop: () => void log.push(`stop ${key}`),
    setVolume: () => {},
    setPosition: () => {},
  });
  let music: string | undefined;
  Object.assign(s.game, {
    assets: { load: () => Promise.resolve() },
    audio: {
      updateListener: () => {},
      resolve: (key: string) => [key],
      play: (key: string) => (log.push(`play ${key}`), handle(key)),
      music: (key: string) => ((music = key), log.push(`music ${key}`), handle(key)),
      stopMusic: () => ((music = undefined), void log.push('music stop')),
      get currentMusic() {
        return music;
      },
    },
  });
  // The helper builds on the core sources, and the package on its declarations.
  return Object.assign(s, { log }) as unknown as Scene<never> & {
    tick(n?: number): void;
    log: string[];
  };
}

/** An AnimatedSprite: two animations, with an event on the second frame of `walk`. */
export class Walker extends Sprite {
  static override objectName = 'Walker';
  override create() {
    const sheet = gridSheet({ width: 8, height: 8, spacing: 0 }, 64, 8);
    const file = {
      animations: {
        idle: { frames: [0, 1], fps: 3 },
        walk: { frames: [2, 3, 4], fps: 10, events: { '1': 'step' } },
        wave: { frames: [5, 6, 7], fps: 7, loop: false },
      },
    };
    this.initSheet({
      animations: resolveAnimations(file as never, sheet),
      textures: [],
      sheet,
      defaultAnimation: 'idle',
    } as never);
  }
}

/** What a sequence can change in a scene, without the timers and steps watching takes. */
export function outcome(s: Scene<never>) {
  const { x, y, zoom, rotation, following } = s.camera;
  return {
    camera: { x, y, zoom, rotation, following: (following as { id?: number })?.id },
    music: s.game.audio.currentMusic,
    objects: s.snapshot().objects,
  };
}

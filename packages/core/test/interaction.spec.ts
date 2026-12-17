// behaviors.interactor / interactable: use what is in front.
import { describe, expect, it } from 'vitest';
import { Interactor, behaviors, type InteractorOptions } from '../src/behaviors/index';
import { InputManager } from '../src/input/input';
import { GameObject } from '../src/objects/game-object';
import { hold, mapScene, release } from './map-helpers';

const box = { type: 'box' as const, x: -8, y: -8, width: 16, height: 16 };
const log: string[] = [];
class Sign extends GameObject {
  static override hitbox = box;
  static override behaviors = [
    behaviors.interactable({
      onInteract: (sign) => log.push(`use ${sign.label}`),
      onFocus: (sign) => log.push(`focus ${sign.label}`),
      onBlur: (sign) => log.push(`blur ${sign.label}`),
    }),
  ];
}
class Lever extends GameObject {
  static override behaviors = [
    behaviors.interactable({ range: 4, onInteract: (o) => log.push(`use ${o.label}`) }),
  ];
}

function setup(options?: InteractorOptions) {
  log.length = 0;
  class Hero extends GameObject {
    static override hitbox = box;
    static override behaviors = [
      behaviors.eightDirections({ speed: 60 }),
      behaviors.interactor(options),
    ];
  }
  const scene = mapScene();
  const hero = scene.spawn(Hero, { x: 100, y: 100 });
  const sign = (label: string, x: number, y: number) => scene.spawn(Sign, { label, x, y });
  return { scene, hero, sign, interactor: hero.behavior(Interactor)! };
}
const press = (scene: ReturnType<typeof mapScene>, code = 'KeyX') => {
  hold(scene, code);
  scene.tick(1);
  release(scene, code);
  scene.tick(1);
};

describe('interactor', () => {
  it('uses the nearest object in front, with the action', () => {
    const { scene, hero, sign, interactor } = setup();
    sign('below', 100, 130);
    sign('farther', 100, 138);
    sign('right', 125, 100);
    scene.tick(1);
    expect(interactor.direction).toEqual({ x: 0, y: 1 });
    expect(interactor.target?.label).toBe('below');
    press(scene);
    expect(log).toEqual(['focus below', 'use below']);
    // One step to the right turns the hero.
    press(scene, 'ArrowRight');
    expect(interactor.target?.label).toBe('right');
    press(scene);
    expect(log.slice(2)).toEqual(['blur below', 'focus right', 'use right']);
    hero.x -= 100;
    scene.tick(1);
    expect(interactor.target).toBeUndefined();
    press(scene);
    expect(log.slice(5)).toEqual(['blur right']);
  });

  it('keeps to its range, and to the one of the object', () => {
    const { scene, interactor } = setup({ range: 10 });
    scene.spawn(Sign, { label: 'a', x: 100, y: 127 });
    scene.tick(1);
    expect(interactor.target).toBeUndefined(); // 11 px away
    scene.spawn(Lever, { label: 'lever', x: 100, y: 111 });
    scene.tick(1);
    expect(interactor.target?.label).toBe('lever'); // 3 px, its own range is 4
  });

  it('prefers what is straight ahead among equally near objects, then the first spawned', () => {
    const { scene, sign, interactor } = setup();
    sign('side', 112, 130);
    sign('ahead', 100, 130);
    sign('twin', 100, 130);
    scene.tick(1);
    expect(interactor.target?.label).toBe('ahead');
  });

  it('ignores disabled and destroyed objects', () => {
    const { scene, sign, interactor } = setup();
    const a = sign('a', 100, 130);
    const b = sign('b', 100, 135);
    scene.tick(1);
    a.behaviors[0]!.enabled = false;
    scene.tick(1);
    expect(interactor.target).toBe(b);
    b.destroy();
    scene.tick(1);
    expect(interactor.target).toBeUndefined();
    expect(log).toEqual(['focus a', 'blur a', 'focus b']);
  });

  it('uses the direction it is given', () => {
    const { scene, sign, interactor } = setup({ facing: () => ({ x: -5, y: 0 }) });
    sign('left', 75, 100);
    sign('below', 100, 125);
    scene.tick(1);
    expect(interactor.target?.label).toBe('left');
    expect(interactor.direction).toEqual({ x: -1, y: 0 });
  });

  it('listens to `interact` when the game has that action', () => {
    const { scene, sign } = setup();
    Object.assign(scene.game, {
      input: new InputManager({ actions: { interact: ['KeyF'] } } as never, undefined, () => []),
    });
    sign('a', 100, 130);
    const step = () => {
      scene.game.input.update();
      scene.step(1 / 60);
    };
    scene.game.input.keyDown('KeyX');
    step();
    expect(log).toEqual(['focus a']);
    scene.game.input.keyDown('KeyF');
    step();
    expect(log).toEqual(['focus a', 'use a']);
  });

  it('uses what is clicked or tapped within range, in front or not', () => {
    const click = (options: InteractorOptions, x: number, y: number) => {
      const { scene, sign } = setup(options);
      sign('behind', 100, 75);
      sign('far', 300, 100);
      const at = scene.camera.toScreen({ x, y });
      scene.game.input.pointerDown(1, 'mouse', 0, at);
      scene.tick(1);
      return log.filter((l) => l.startsWith('use'));
    };
    expect(click({}, 100, 75)).toEqual(['use behind']);
    expect(click({}, 300, 100)).toEqual([]);
    expect(click({ pointer: false }, 100, 75)).toEqual([]);
  });

  it('is the same after a rollback', () => {
    const { scene, sign, interactor } = setup();
    const a = sign('a', 100, 130);
    press(scene, 'ArrowLeft');
    const before = scene.snapshot();
    const text = JSON.stringify({ ...before, memory: undefined });
    const { direction } = interactor;
    press(scene, 'ArrowDown');
    expect(interactor.target).toBe(a);
    for (const snapshot of [before, JSON.parse(text)]) {
      scene.restore(snapshot);
      expect(interactor.direction).toEqual(direction);
      expect(interactor.target).toBeUndefined();
      press(scene, 'ArrowDown');
      expect(interactor.target).toBe(a);
    }
  });
});

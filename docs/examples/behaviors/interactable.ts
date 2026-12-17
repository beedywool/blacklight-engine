// Arrows move. The chest that X would open lights up; an open one cannot be used again. The last
// chest has a longer reach.
import { Graphics, Interactable, Scene, behaviors } from '@blacklight/core';

const GREY = 0x8e8e8e;

const open = (range?: number) =>
  behaviors.interactable({
    range,
    onFocus: (chest) => (chest.tint = 0xffffff),
    onBlur: (chest) => (chest.tint = GREY),
    onInteract: (chest) => {
      chest.behavior(Interactable)!.enabled = false;
      const lid = chest.scene.spawn(Graphics, { parent: chest, y: -34 });
      lid.draw.rect(-50, -14, 100, 14).fill(0xe60012);
    },
  });

class Hero extends Graphics {
  static override behaviors = [behaviors.eightDirections({ speed: 320 }), behaviors.interactor()];

  override create() {
    this.draw.circle(0, 0, 26).fill(0xffffff);
  }
}

export default class Example extends Scene {
  override create() {
    [undefined, undefined, 160].forEach((range, i) => {
      const chest = this.spawn(Graphics, { x: 340 + i * 300, y: 260, tint: GREY });
      chest.draw.rect(-50, -34, 100, 68).fill(0xffffff);
      chest.collision.solid = true;
      chest.addBehavior(open(range));
    });
    this.spawn(Hero, { x: 340, y: 480 });
  }
}

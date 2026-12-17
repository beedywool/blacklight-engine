// Depth sorting of scene layers (static layerSort) and elevation.
import { describe, expect, it } from 'vitest';
import { hitTest } from '../src/behaviors/pointer';
import type { LayerSort } from '../src/depth';
import { Container } from '../src/objects/basic';
import { GameObject } from '../src/objects/game-object';
import { Scene } from '../src/scene';
import { mapScene } from './map-helpers';

class Tree extends GameObject {
  static override hitbox = { type: 'box' as const, x: -8, y: 20, width: 16, height: 12 };
}
class Post extends GameObject {
  static override sortOffset = 40;
}

const sorted = (sort: LayerSort) => {
  class Sorted extends Scene {
    static override layers = ['main', 'sorted'];
    static override layerSort = { sorted: sort };
  }
  return mapScene(Sorted as new () => Scene<never>);
};
const order = (scene: Scene<never>, layer = 'sorted') =>
  scene.layer(layer).children.map((c) => (c as GameObject).id);

describe('static layerSort', () => {
  it("orders by the feet: the bottom of the hitbox, the position, or the class's offset", () => {
    const scene = sorted('y');
    const tree = scene.spawn(Tree, { y: 100, layer: 'sorted' }); // feet at 132
    const ball = scene.spawn(Container, { y: 120, layer: 'sorted' });
    const post = scene.spawn(Post, { y: 95, layer: 'sorted' }); // feet at 135
    scene.draw(1);
    expect(order(scene)).toEqual([ball.id, tree.id, post.id]);
    ball.y = 134;
    scene.draw(1);
    expect(order(scene)).toEqual([tree.id, ball.id, post.id]);
    tree.sortOffset = 60;
    scene.draw(1);
    expect(order(scene)).toEqual([ball.id, post.id, tree.id]);
  });

  it('puts zIndex first, and the spawn order between equals', () => {
    const scene = sorted('y');
    const spawn = (y: number) => scene.spawn(Container, { y, layer: 'sorted' });
    const [a, b, c, d] = [spawn(50), spawn(50), spawn(50), spawn(10)];
    a.y = 60;
    scene.draw(1);
    expect(order(scene)).toEqual([d.id, b.id, c.id, a.id]);
    // Back at the same depth: the same order as at first, not the one of the last frame.
    a.y = 50;
    scene.draw(1);
    expect(order(scene)).toEqual([d.id, a.id, b.id, c.id]);
    d.zIndex = 1;
    c.zIndex = -1;
    scene.draw(1);
    expect(order(scene)).toEqual([c.id, a.id, b.id, d.id]);
  });

  it("uses the position itself with 'iso', and any number with a function", () => {
    const scene = sorted('iso');
    const tree = scene.spawn(Tree, { y: 100, layer: 'sorted' });
    const ball = scene.spawn(Container, { y: 120, layer: 'sorted' });
    ball.elevation = 80; // raised, still standing at y 120
    scene.draw(1);
    expect(order(scene)).toEqual([tree.id, ball.id]);

    const reversed = sorted((object) => -object.x);
    const [left, right] = [1, 2].map((x) => reversed.spawn(Container, { x, layer: 'sorted' }));
    reversed.draw(1);
    expect(order(reversed)).toEqual([right!.id, left!.id]);
  });

  it('gives the same order after a rollback', () => {
    const scene = sorted('y');
    const objects = [1, 2, 3].map(() => scene.spawn(Container, { y: 5, layer: 'sorted' }));
    const before = scene.snapshot();
    objects[0]!.destroy();
    scene.tick();
    scene.restore(before);
    scene.draw(1);
    expect(order(scene)).toEqual(objects.map((o) => o.id));
  });

  it('leaves other layers in spawn order', () => {
    const scene = sorted('y');
    const ids = [30, 20, 10].map((y) => scene.spawn(Container, { y }).id);
    scene.draw(1);
    expect(order(scene, 'main')).toEqual(ids);
  });

  it('names a layer that does not exist', () => {
    class Wrong extends Scene {
      static override layers = ['actors'];
      static override layerSort = { actor: 'y' as const };
    }
    expect(() => mapScene(Wrong)).toThrow(/sorts the layer "actor".*Did you mean "actors"/);
  });
});

describe('elevation', () => {
  it('draws higher, between two steps too, and leaves the ground position alone', () => {
    const scene = mapScene();
    const box = scene.spawn(Tree, { x: 10, y: 100 });
    const drawnY = () => box.toGlobal({ x: 0, y: 0 }).y - scene.world.toGlobal({ x: 0, y: 0 }).y;
    scene.tick();
    box.elevation = 20;
    scene.draw(0.5);
    expect(drawnY()).toBe(90);
    scene.tick();
    scene.draw(1);
    expect(drawnY()).toBe(80);
    expect(box.y).toBe(100);
    expect(box.worldShape()).toMatchObject({ rect: { y: 120 } });
    // What is clicked is what is seen.
    expect(hitTest(box, { x: 10, y: 105 })).toBe(true);
    expect(hitTest(box, { x: 10, y: 125 })).toBe(false);
  });

  it('is followed by the camera', () => {
    const scene = mapScene();
    const box = scene.spawn(Container, { x: 10, y: 100, elevation: 30 });
    scene.camera.follow(box, { lerp: 1 });
    scene.tick();
    expect(scene.camera.y).toBe(70);
  });

  it('survives snapshots with sortOffset, which stay as they were without them', () => {
    const scene = mapScene();
    const plain = scene.spawn(Container);
    const post = scene.spawn(Post, { elevation: 12 });
    const before = scene.snapshot();
    expect(before.objects[0]!.core).not.toHaveProperty('elevation');
    expect(before.objects[1]!.core).not.toHaveProperty('sortOffset');
    post.sortOffset = undefined;
    const cleared = scene.snapshot();
    post.elevation = 0;
    plain.elevation = 5;
    scene.restore(before);
    expect([plain.elevation, post.elevation, post.sortOffset]).toEqual([0, 12, 40]);
    scene.restore(JSON.parse(JSON.stringify({ ...cleared, memory: undefined })));
    expect(post.sortOffset).toBeUndefined();
  });
});

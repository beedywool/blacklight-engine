// `@blacklight/ai/debug`: what enemies think, drawn over the game. Import it in dev only, so that
// release builds do not contain it.
import { shapeBounds, type Point, type Scene } from '@blacklight/core';
import { Container, Graphics, Text } from 'pixi.js';
import { Brain } from './brain';

const CALM = 0x5fd39a;
const ALERT = 0xffd60a;

/**
 * Draws over a scene what each brain is doing: its state, its sight cone cut by walls (yellow when
 * it sees its target), the way it walks and the last place it saw someone. F9 shows and hides it.
 *
 * It does nothing in a release build. Import it behind `import.meta.env.DEV`, and the bundler
 * leaves it out of the release altogether.
 *
 * @returns A function that removes it. It also ends with the scene.
 * @example
 * ```ts
 * // In the scene's create():
 * if (import.meta.env.DEV) {
 *   void import('@blacklight/ai/debug').then(({ showBrains }) => showBrains(this));
 * }
 * ```
 */
export function showBrains(scene: Scene<never>): () => void {
  const { game } = scene;
  if (game.release || scene.world.destroyed) return () => {};
  const layer = new Container({ label: 'blacklight-ai-debug' });
  const draw = new Graphics();
  const labels = new Map<Brain, Text>();
  layer.addChild(draw);
  scene.world.addChild(layer);

  const refresh = () => {
    draw.clear();
    if (!layer.visible) return;
    const minds = scene.objects.map((o) => o.behavior(Brain)).filter((b) => b !== undefined);
    for (const [mind, label] of labels) {
      if (minds.includes(mind)) continue;
      label.destroy();
      labels.delete(mind);
    }
    for (const mind of minds) {
      drawMind(draw, mind);
      let label = labels.get(mind);
      if (!label) {
        label = new Text({
          text: '',
          style: {
            fontFamily: 'ui-monospace, monospace',
            fontSize: 12,
            fill: 0xffffff,
            stroke: { color: 0x080808, width: 3 },
          },
        });
        label.anchor.set(0.5, 1);
        labels.set(mind, label);
        layer.addChild(label);
      }
      label.text = `${mind.state}${mind.blocked ? ' · blocked' : ''}`;
      label.resolution = 2;
      const shape = mind.object.worldShape();
      const top = shape ? shapeBounds(shape).y : mind.object.y;
      label.scale.set(1 / scene.camera.zoom);
      label.position.set(mind.object.x, top - mind.object.elevation - 6);
    }
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.code !== 'F9') return;
    event.preventDefault();
    layer.visible = !layer.visible;
  };
  window.addEventListener('keydown', onKey);
  const stops = [game.events.on('frame', refresh), game.events.on('step', refresh)];
  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    for (const stop of stops) stop();
    window.removeEventListener('keydown', onKey);
    layer.destroy({ children: true });
  };
  scene.disposables.add(remove);
  return remove;
}

function drawMind(draw: Graphics, mind: Brain): void {
  const { object } = mind;
  const { sight } = mind.options;
  const color = mind.sees ? ALERT : CALM;
  const eyes = mind.eyes;
  if (sight) {
    const width = ((sight.angle ?? 90) * Math.PI) / 180;
    const rays = Math.max(8, Math.ceil(width / 0.1));
    const outline: Point[] = width >= 2 * Math.PI ? [] : [eyes];
    for (let i = 0; i <= rays; i++) {
      const angle = mind.angle - width / 2 + (width * i) / rays;
      const to = {
        x: eyes.x + Math.cos(angle) * sight.distance,
        y: eyes.y + Math.sin(angle) * sight.distance,
      };
      const hit = object.scene.raycast(
        eyes,
        to,
        (o) =>
          !!o.collision.solid &&
          o !== object &&
          o !== mind.target &&
          !sight.through?.includes(o.collision.layer ?? 'default') &&
          !o.behavior(Brain),
      );
      outline.push(hit?.point ?? to);
    }
    draw
      .poly(outline.flatMap((p) => [p.x, p.y]))
      .fill({ color, alpha: 0.12 })
      .stroke({ color, width: 1, alpha: 0.5 });
    if (sight.near) draw.circle(eyes.x, eyes.y, sight.near).stroke({ color, width: 1, alpha: 0.3 });
  } else {
    draw
      .moveTo(eyes.x, eyes.y)
      .lineTo(eyes.x + Math.cos(mind.angle) * 24, eyes.y + Math.sin(mind.angle) * 24)
      .stroke({ color, width: 2 });
  }
  if (mind.path.length > 0) {
    draw.moveTo(object.x, object.y);
    for (const p of mind.path) draw.lineTo(p.x, p.y);
    draw.stroke({ color: 0xffffff, width: 1.5, alpha: 0.7 });
    for (const p of mind.path) draw.circle(p.x, p.y, 3).fill({ color: 0xffffff, alpha: 0.8 });
  }
  const { lastSeen } = mind;
  if (lastSeen && !mind.sees) {
    const { x, y } = lastSeen;
    draw
      .moveTo(x - 5, y - 5)
      .lineTo(x + 5, y + 5)
      .moveTo(x + 5, y - 5)
      .lineTo(x - 5, y + 5)
      .stroke({ color: ALERT, width: 2 });
  }
}

// Debug methods of the VS Code scene editor. Its page runs the game in a hidden frame, opens the
// edited scene there paused and asks for pictures: the world as the scene's code draws it (without
// the layout's objects, which the editor draws itself so they can move) and each layout object
// as the game draws it, with its bounds. Edits are applied to every game running the scene.
import { Rectangle, type Container } from 'pixi.js';
import type { Game } from '../game';
import { editTilemap } from './tilemaps';
import { layoutIndex, loadLayout, type SceneLayout } from '../layout';
import type { GameObject } from '../objects/game-object';
import type { Scene } from '../scene';

/**
 * A layout object as the game draws it, for the scene editor.
 * @internal
 */
export interface EditorObject {
  /** Index in the layout file. */
  index: number;
  type: string;
  /** Bounds around the object's origin, before its angle and scale. */
  bounds: { x: number; y: number; width: number; height: number };
  /** PNG data URL of the object, before its angle and scale; absent when it draws nothing. */
  image?: string;
}

/**
 * What `editor.snapshot` answers.
 * @internal
 */
export interface EditorSnapshot {
  scene: string;
  /** World size (`static size` of the scene, else the design size). */
  width: number;
  height: number;
  /** PNG data URL of the world without the layout's objects, drawn at `scale`. */
  image?: string;
  scale: number;
  objects: EditorObject[];
}

type Methods = Record<string, (params: Record<string, unknown>) => unknown>;

function running(game: Game, name: string): Scene<never>[] {
  const out: Scene<never>[] = [];
  const visit = (scene: Scene<never> | undefined) => {
    if (!scene) return;
    if (scene.name === name) out.push(scene);
    scene.hosted.forEach(visit);
  };
  visit(game.scene);
  return out;
}

function worldSize(game: Game, scene: Scene<never>): { width: number; height: number } {
  const size = (scene.constructor as typeof Scene).size;
  return size ?? { width: game.config.resolution.width, height: game.config.resolution.height };
}

/** Objects of a scene that a layout spawned, by layout index. */
function placed(scene: Scene<never>): Map<number, GameObject> {
  const out = new Map<number, GameObject>();
  for (const object of scene.objects) {
    const index = object.alive ? layoutIndex(object) : undefined;
    if (index !== undefined) out.set(index, object);
  }
  return out;
}

async function picture(
  game: Game,
  target: Container,
  frame: Rectangle,
  resolution: number,
): Promise<string | undefined> {
  if (frame.width <= 0 || frame.height <= 0) return undefined;
  return game.app.renderer.extract.base64({ target, frame, resolution, format: 'png' });
}

/**
 * Adds the editors' methods to a debug channel's methods: `editor.open`, `editor.snapshot`,
 * `editor.layout` and `editor.tilemap`.
 * @internal
 */
export function editorMethods(game: Game): Methods {
  // One edit at a time: a later one must not land first because an image was still loading.
  let queue: Promise<unknown> = Promise.resolve();
  return {
    /** Shows a scene paused and silent: the editor's hidden frame. */
    'editor.open': async ({ scene }) => {
      const name = String(scene);
      game.audio.volume('master', 0);
      if (game.scene?.name !== name) await game.goto(name as never);
      game.pause();
      const current = running(game, name)[0]!;
      return { scene: name, ...worldSize(game, current) };
    },

    /** Pictures of the world (`world: false` skips it) and of each layout object. */
    'editor.snapshot': async ({ scene, world = true, maxSize = 2048 }) => {
      const name = String(scene);
      const current = running(game, name)[0];
      if (!current) throw new Error(`Scene "${name}" is not running: call editor.open first.`);
      const size = worldSize(game, current);
      const objects = placed(current);
      const scale = Math.min(1, Number(maxSize) / Math.max(size.width, size.height));
      let image: string | undefined;
      if (world) {
        // The world without camera and without the layout's objects.
        const hidden = [...objects.values()].filter((o) => o.visible);
        for (const object of hidden) object.visible = false;
        const { x, y } = current.world.position;
        const { x: px, y: py } = current.world.pivot;
        const { x: sx, y: sy } = current.world.scale;
        const rotation = current.world.rotation;
        current.world.position.set(0, 0);
        current.world.pivot.set(0, 0);
        current.world.scale.set(1);
        current.world.rotation = 0;
        try {
          image = await picture(
            game,
            current.world,
            new Rectangle(0, 0, size.width, size.height),
            scale,
          );
        } finally {
          current.world.position.set(x, y);
          current.world.pivot.set(px, py);
          current.world.scale.set(sx, sy);
          current.world.rotation = rotation;
          for (const object of hidden) object.visible = true;
        }
      }
      const out: EditorObject[] = [];
      for (const [index, object] of [...objects].sort((a, b) => a[0] - b[0])) {
        const local = object.getLocalBounds();
        const bounds = { x: local.x, y: local.y, width: local.width, height: local.height };
        const entry: EditorObject = { index, type: object.objectName, bounds };
        // One picture per object, at most 512 px wide, up to 200 objects.
        if (out.length < 200 && local.width > 0 && local.height > 0) {
          const resolution = Math.min(1, 512 / Math.max(local.width, local.height));
          entry.image = await picture(
            game,
            object,
            new Rectangle(local.x, local.y, local.width, local.height),
            resolution,
          );
        }
        out.push(entry);
      }
      return { scene: name, ...size, image, scale, objects: out } satisfies EditorSnapshot;
    },

    /** Replaces the layout's objects of every running copy of the scene (live editing). */
    'editor.layout': ({ scene, layout }) => {
      const name = String(scene);
      let count = 0;
      for (const current of running(game, name)) {
        for (const object of placed(current).values()) object.destroy();
        count += loadLayout(current, layout as SceneLayout).length;
      }
      return { scene: name, objects: count };
    },

    /** Shows the unsaved content of a `.tilemap.json` in every running scene that uses it. */
    'editor.tilemap': ({ file, saved, map }) => {
      const result = queue.then(() => editTilemap(game, file, saved, map));
      queue = result.catch(() => {});
      return result;
    },
  };
}

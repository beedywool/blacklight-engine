// @blacklight-deterministic
import {
  DMath,
  type GameObject,
  type GameObjectClass,
  type ObjectName,
  type Point,
  type Scene,
} from '@blacklight/core';
import { combat } from './combat';
import type { FrameWindow } from './data';
import type { Pattern } from './patterns';
import { Projectile } from './projectile';

/** A class with the `projectile` behavior, or its name. */
export type ShotClass = GameObjectClass | ObjectName;

/** Options of {@link shoot}. */
export interface ShootOptions {
  /** Who shoots, or where from. Shots that leave later start where the shooter is then. */
  from: GameObject | Point;
  /** Direction in radians. @defaultValue towards `target`, else the rotation of `from` */
  angle?: number;
  /** What homing projectiles follow and lobs land on. Homing picks the nearest enemy without it. */
  target?: GameObject;
  /** Team it shoots for. Without one, it hurts everyone but the shooter. */
  team?: string;
  /** Several projectiles: `patterns.fan({ count: 5, spread: 40 })`. @defaultValue one */
  pattern?: Pattern;
  /** Where the shot leaves, from the shooter, for one facing right. */
  offset?: Point;
  /** Layer of the scene. @defaultValue the default layer */
  layer?: string;
  /** Name of the attack, given in the {@link Hit}. */
  attack?: string;
}

/** What an attack shoots. */
export interface ShotSpec extends Omit<
  ShootOptions,
  'from' | 'angle' | 'target' | 'team' | 'attack'
> {
  /** Frame the projectiles leave on. */
  frame: FrameWindow;
  /** Class of the projectile, or its name. */
  type: ShotClass;
}

/**
 * Shoots projectiles of a class that has the `projectile` behavior. Those that have ended are used
 * again instead of creating new ones; `create()` therefore runs once per object, and `onLaunch`
 * every time.
 *
 * @returns The projectiles, fewer than asked when the class has its `max` in the air.
 * @example
 * ```ts
 * import { patterns, shoot } from '@blacklight/action';
 *
 * shoot(this.scene, Arrow, { from: this, target: hero, team: 'enemies' });
 * shoot(this.scene, Spore, { from: { x: 400, y: 80 }, pattern: patterns.ring({ count: 8 }) });
 * ```
 */
export function shoot(scene: Scene<never>, type: ShotClass, options: ShootOptions): GameObject[] {
  const { from, target, pattern = [{}] } = options;
  const owner = 'sceneTransform' in from ? from : undefined;
  const aim =
    options.angle ??
    (target ? DMath.atan2(target.y - from.y, target.x - from.x) : (owner?.rotation ?? 0));
  const shots: GameObject[] = [];
  for (const shot of pattern) {
    const projectile = take(scene, type, options.layer);
    if (!projectile) break;
    projectile.launch({
      x: from.x,
      y: from.y,
      angle: aim + ((shot.angle ?? 0) * DMath.PI) / 180,
      delay: shot.delay ?? 0,
      speed: shot.speed ?? 1,
      owner,
      target,
      team: options.team,
      offset: options.offset,
      attack: options.attack,
    });
    shots.push(projectile.object);
  }
  return shots;
}

/**
 * Creates projectiles before they are needed, so the first volley of a boss costs nothing.
 *
 * @example
 * ```ts
 * import { prewarm } from '@blacklight/action';
 *
 * create() {
 *   prewarm(this, Petal, 60);
 * }
 * ```
 */
export function prewarm(scene: Scene<never>, type: ShotClass, count: number, layer?: string): void {
  for (let i = 0; i < count; i++) make(scene, type, layer);
}

function classOf(scene: Scene<never>, type: ShotClass): GameObjectClass {
  return typeof type === 'string' ? scene.game.objectClass(type, scene.name) : type;
}

function make(scene: Scene<never>, type: ShotClass, layer?: string): Projectile {
  const object = scene.spawn(classOf(scene, type), { layer });
  const projectile = object.behavior(Projectile);
  if (projectile) return projectile;
  const name = object.objectName;
  object.destroy();
  throw new Error(
    `${name} cannot be shot: add projectile({ speed: … }) to its \`static behaviors\`.`,
  );
}

/** A projectile at rest, or a new one; `undefined` when the class has its `max` in the air. */
function take(scene: Scene<never>, type: ShotClass, layer?: string): Projectile | undefined {
  const Class = classOf(scene, type);
  const parent = scene.layer(layer ?? scene.defaultLayer);
  let flying = 0;
  let max = Infinity;
  const { projectiles } = combat(scene);
  for (const projectile of combat(scene).sorted(projectiles)) {
    if (projectile.object.constructor !== Class) continue;
    max = projectile.options.max ?? 128;
    if (projectile.active) flying++;
    else if (projectile.object.parent === parent) return projectile;
  }
  return flying < max ? make(scene, type, layer) : undefined;
}

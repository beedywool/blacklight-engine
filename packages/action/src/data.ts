// @blacklight-deterministic
import type { ActionName, AnimationName, HitboxSpec } from '@blacklight/core';
import type { ShotSpec } from './shoot';

/** A box, circle or polygon around the object, drawn for an object that faces right. */
export type Shape = Exclude<HitboxSpec, string>;

/**
 * When something of an attack happens, in frames of its animation counted from 0: one frame, from
 * one frame to another (both included), or every frame that carries an event of the `.anim.json`
 * (`"events": { "2": "swing", "3": "swing" }`).
 */
export type FrameWindow = number | readonly [from: number, to: number] | (string & {});

/** What a hit does to the one who takes it. */
export interface HitEffect {
  /** Health taken. @defaultValue `1` */
  damage?: number;
  /** Distance the target is pushed back, in px; divided by its `weight`. @defaultValue `0` */
  knockback?: number;
  /** Speed the target is thrown up at, in px/s, in a side view. @defaultValue `0` */
  launch?: number;
  /** Time the target cannot act, in ms. @defaultValue `200` */
  stun?: number;
  /**
   * Time both fighters stop on impact, in ms. The player's `a11y.hitStop` setting shortens it or
   * turns it off. @defaultValue `60`, `0` for projectiles and `touch`
   */
  hitStop?: number;
  /**
   * Camera shake in world px, or with its duration in ms. The player's `a11y.screenShake` setting
   * weakens it or turns it off. @defaultValue `0`
   */
  shake?:
    | number
    | {
        /** Strength in world px. */
        intensity: number;
        /** Length in ms. @defaultValue `200` */
        duration?: number;
      };
}

/** A hitbox of an attack and the frames it is out. Each one hits a target once. */
export interface HitWindow extends HitEffect {
  /** Frames the hitbox is out. */
  frames: FrameWindow;
  /** Where it hits, for a fighter facing right. */
  shape: Shape | readonly Shape[];
}

/** When an attack can turn into another one before it ends. */
export interface CancelWindow<N extends string = string> {
  /** Attacks it can turn into. */
  into: N | readonly N[];
  /** Frames where it can. */
  frames: FrameWindow;
  /** `'hit'`: only once this attack has hit someone. @defaultValue `'always'` */
  on?: 'hit' | 'always';
}

/**
 * One attack of a fighter. What it does on a hit (`damage`, `knockback`…) applies to all of its
 * `hits`, and each of them can change it.
 */
export interface AttackDefinition<N extends string = string> extends HitEffect {
  /**
   * Animation it plays. With animations by direction (`slash-left`, `slash-up`) the one that faces
   * the right way is picked. @defaultValue the one named like the attack, if the sprite has it
   */
  animation?: AnimationName;
  /** Length in frames, without an animation. @defaultValue two more than the last frame used */
  frames?: number;
  /** Frames per second, without an animation. @defaultValue `12` */
  fps?: number;
  /** Hitboxes and their frames. */
  hits?: readonly HitWindow[];
  /** Hurtboxes that replace the usual one on some frames; `'none'` cannot be hit. */
  hurt?: readonly {
    /** Frames it applies to. */
    frames: FrameWindow;
    /** Where the fighter can be hit, or `'none'`. */
    shape: Shape | 'none';
  }[];
  /**
   * Action of `game.config.ts` that starts it. In a list, the last one is pressed while the others
   * are held: `['down', 'punch']`. When several attacks share an action, the first listed starts a
   * combo and the others follow through `cancels`.
   */
  input?: ActionName | readonly ActionName[];
  /** Attacks it can turn into, and when: the links of a combo. */
  cancels?: readonly CancelWindow<N>[];
  /** Distance it steps forward when it starts, in px. @defaultValue `0` */
  lunge?: number;
  /** A hit neither stuns the fighter nor stops the attack. @defaultValue `false` */
  armor?: boolean;
  /** Time before it can start again, in ms. @defaultValue `0` */
  cooldown?: number;
  /** The fighter can walk during the attack. @defaultValue `false` */
  moves?: boolean;
  /** Projectiles it shoots, and the frame they leave on. */
  shoots?: ShotSpec;
}

/**
 * Attacks of a fighter, by name. Their names are then checked by TypeScript in `cancels` and in
 * `fighter.attack()`.
 *
 * @example
 * ```ts
 * import { defineAttacks } from '@blacklight/action';
 *
 * export const attacks = defineAttacks({
 *   jab: {
 *     input: 'action',
 *     damage: 4,
 *     hits: [{ frames: [1, 2], shape: { type: 'box', x: 10, y: -8, width: 34, height: 16 } }],
 *     cancels: [{ into: 'hook', frames: [2, 5] }],
 *   },
 *   hook: {
 *     input: 'action',
 *     damage: 9,
 *     knockback: 80,
 *     hits: [{ frames: [2, 3], shape: { type: 'circle', x: 30, radius: 24 } }],
 *   },
 * });
 * ```
 */
export function defineAttacks<const A extends string>(
  attacks: Record<A, AttackDefinition<NoInfer<A>>>,
): Readonly<Record<A, AttackDefinition<A>>> {
  return attacks as Readonly<Record<A, AttackDefinition<A>>>;
}

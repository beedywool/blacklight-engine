import { Animator, type AnimatorState, GameObject } from '@blacklight/core';
import type { SequenceValue } from './format';

/** What an animation track needs of its target: a `Sprite`, or anything that plays by name. */
export interface SequenceAnimated {
  /** Plays an animation. */
  play(name: string, options?: { restart?: boolean; speed?: number }): unknown;
}

/** The animator of a core sprite, as skipping uses it. */
interface SpriteLike extends SequenceAnimated {
  animator?: {
    animations: Animator['animations'];
    defaultName: string | undefined;
    paused: boolean;
    capture(): AnimatorState;
    restore(state: AnimatorState): void;
  };
  syncFrame?(): void;
}

/** Runs the animations of a sprite without its frame and end events, while a sequence is skipped. */
export class SilentAnimation {
  private readonly ghost: Animator | undefined;

  constructor(private readonly target: SpriteLike) {
    const { animator } = target;
    if (animator)
      this.ghost = new Animator(
        animator.animations,
        { frame: () => {}, end: () => {} },
        animator.defaultName,
      );
  }

  private with(change: (ghost: Animator) => void): void {
    const { animator } = this.target;
    if (!this.ghost || !animator) return;
    this.ghost.restore(animator.capture());
    this.ghost.paused = animator.paused;
    change(this.ghost);
    animator.restore(this.ghost.capture());
  }

  play(name: string, speed: number): void {
    if (!this.ghost) {
      this.target.play(name, { restart: true, speed });
      return;
    }
    this.with((ghost) => {
      ghost.play(name, true);
      ghost.speed = speed;
    });
  }

  step(ms: number): void {
    this.with((ghost) => ghost.step(ms));
  }

  /** Shows the frame reached. */
  done(): void {
    this.target.syncFrame?.();
  }
}

const HEX = /^#[0-9a-f]{6}$/i;

function holder(
  root: object,
  path: string,
): { object: Record<string, unknown>; key: string } | undefined {
  const parts = path.split('.');
  const key = parts.pop()!;
  let object = root as Record<string, unknown>;
  for (const part of parts) {
    const next = object[part];
    if (typeof next !== 'object' || next === null) return undefined;
    object = next as Record<string, unknown>;
  }
  return key in object ? { object, key } : undefined;
}

/** Reads a property a track can hold; `undefined` when the object has no such property. */
export function readProperty(root: object, path: string): SequenceValue | undefined {
  const at = holder(root, path);
  const value = at?.object[at.key];
  return typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean'
    ? value
    : undefined;
}

/**
 * Writes a property; `jump` moves without display interpolation.
 * @returns `false` when the object has no such property.
 */
export function writeProperty(
  root: object,
  path: string,
  value: SequenceValue,
  jump: boolean,
): boolean {
  const at = holder(root, path);
  if (!at) return false;
  const { object, key } = at;
  // Tints and light colors are numbers in the engine, and `#rrggbb` in the file.
  object[key] =
    typeof value === 'string' && HEX.test(value) && typeof object[key] === 'number'
      ? parseInt(value.slice(1), 16)
      : value;
  if (jump && root instanceof GameObject) {
    if (path === 'x') root.prevX = root.x;
    if (path === 'y') root.prevY = root.y;
    if (path === 'elevation') root.prevElevation = root.elevation;
  }
  return true;
}

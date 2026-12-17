import type { AudioEffect } from '../audio-effects';
import type { Encoded } from '../serialize';
import type { GameObject } from './game-object';
import { TriggerZone } from './zones';

/**
 * A part of the map with its own sound: the echo of a cave, the muffled world under water. It is
 * heard while one of the objects it `detects` is inside or, without `detects`, while the middle of
 * the camera is. Where zones overlap the highest `priority` is heard, then the last one entered.
 * Only sound changes, so players of an online game may each hear their own.
 *
 * @example
 * ```ts
 * this.spawn(AudioZone, {
 *   x: 1200,
 *   y: 300,
 *   hitbox: { type: 'box', width: 800, height: 600 },
 *   detects: 'Player',
 *   effect: { reverb: 0.5, room: 2.5 },
 * });
 * ```
 */
export class AudioZone extends TriggerZone {
  /** The sound of the place. A new object is needed to change it: `zone.effect = { … }`. */
  effect: AudioEffect = { reverb: 0.4 };
  /** Time to go from one sound to the other, in ms. @defaultValue `400` */
  fade = 400;
  /** Which zone is heard where several overlap. @defaultValue `0` */
  priority = 0;
  private heard: { effect: AudioEffect; priority: number; leave: () => void } | undefined;

  constructor() {
    super();
    this.markEngineKeys();
  }

  /** `true` while this zone changes the sound, or would without a more important one. */
  get active(): boolean {
    return this.heard !== undefined;
  }

  /** @internal */
  override afterContacts(): void {
    super.afterContacts();
    if (!this.alive) return;
    const { camera } = this.scene;
    const inside =
      this.detects === undefined
        ? this.covers({ x: camera.x, y: camera.y })
        : this.inside.length > 0;
    const { heard, effect, priority } = this;
    if (heard && inside && heard.effect === effect && heard.priority === priority) return;
    if (!heard && !inside) return;
    // Entered before the old one is left: the sound goes straight from one to the other.
    this.heard = inside
      ? { effect, priority, leave: this.game.audio.enter(effect, this.fade, priority) }
      : undefined;
    heard?.leave();
  }

  /** Removes the zone and its sound. */
  override destroy(options?: Parameters<GameObject['destroy']>[0]): void {
    this.heard?.leave();
    this.heard = undefined;
    super.destroy(options);
  }

  /** Who is inside, and the sound of the place. */
  override snapshotState(): Record<string, Encoded> {
    const { effect, fade, priority } = this;
    return { ...super.snapshotState(), effect: { ...effect } as Encoded, fade, priority };
  }

  /** Applies {@link AudioZone.snapshotState}. */
  override restoreState(state: Record<string, Encoded>): void {
    super.restoreState(state);
    const { effect, fade, priority } = state as unknown as AudioZone;
    // The same sound keeps playing: a rollback must not start its fade again.
    if (JSON.stringify(effect) !== JSON.stringify(this.effect)) this.effect = { ...effect };
    Object.assign(this, { fade, priority });
  }
}

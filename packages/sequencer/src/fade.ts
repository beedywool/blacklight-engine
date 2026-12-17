import { GameObject, type Scene } from '@blacklight/core';
import { Graphics } from 'pixi.js';

/** The color over a scene. It is an object of the HUD, so snapshots keep it. */
export class SequenceFade extends GameObject {
  static override objectName = 'SequenceFade';
  private readonly cover = new Graphics();
  private shade = 0x000000;

  constructor() {
    super();
    this.addChild(this.cover);
    this.alpha = 0;
    this.markEngineKeys();
  }

  get color(): number {
    return this.shade;
  }
  set color(value: number) {
    this.shade = value;
    this.cover.tint = value;
  }

  override create(): void {
    // Wider than the design area: in `extend` mode the window shows more than it.
    const { width, height } = this.scene;
    this.cover.rect(-2 * width, -2 * height, 5 * width, 5 * height).fill(0xffffff);
    this.cover.tint = this.shade;
  }

  override onRestore(): void {
    this.create();
  }

  override snapshotState(): Record<string, unknown> {
    return { color: this.shade };
  }

  override restoreState(state: Record<string, unknown>): void {
    if (typeof state.color === 'number') this.color = state.color;
  }
}

/** Opacity of the cover of a scene; creates it when needed, above the rest of the HUD. */
export function setFade(scene: Scene<never>, opacity: number, color: number): void {
  let fade = scene.objects.find((o): o is SequenceFade => o instanceof SequenceFade && o.alive);
  if (!fade) {
    if (opacity <= 0) return;
    fade = scene.spawn(SequenceFade, { layer: 'hud' });
  } else if (fade.alpha <= 0 && opacity > 0) scene.hud.addChild(fade);
  fade.color = color;
  fade.alpha = Math.min(1, Math.max(0, opacity));
  if (opacity <= 0) fade.destroy();
}

/**
 * Takes away the color a sequence left over the scene, when its fade track ended above 0 and the
 * scene goes on.
 *
 * @example
 * ```ts
 * import { clearFade, playSequence } from '@blacklight/sequencer';
 *
 * await playSequence(this, 'night-falls').finished; // ends on black
 * this.movePartyToCamp();
 * clearFade(this);
 * ```
 */
export function clearFade(scene: Scene<never>): void {
  setFade(scene, 0, 0);
}

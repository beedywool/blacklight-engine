import { GameObject } from '@blacklight/core';
import { Graphics } from 'pixi.js';
import type { BattleSide } from '../../battle/index';

const COLORS = {
  party: { body: 0x4f8cff, dark: 0x274a8f },
  enemies: { body: 0xe5484d, dark: 0x7d2427 },
} as const;

/**
 * Placeholder figure of a unit on a tactics board: a pawn in its side's color, drawn in code.
 * `TacticsView` spawns them until `figures` gives it your own objects.
 *
 * @example
 * ```ts
 * this.spawn(TacticsUnit, { side: 'enemies', size: 48, ...map.cellToScene(4, 2) });
 * ```
 */
export class TacticsUnit extends GameObject {
  static override serialize = ['side', 'size'];
  /** Which side it belongs to: blue for the party, red for the enemies. */
  side: BattleSide = 'party';
  /** Width of the cell it stands on, in px. */
  size = 48;

  override create(): void {
    this.draw();
  }

  override onRestore(): void {
    this.draw();
  }

  private draw(): void {
    const { body, dark } = COLORS[this.side];
    const u = this.size / 48;
    const g = new Graphics()
      .ellipse(0, 4 * u, 15 * u, 6 * u)
      .fill({ color: 0x000000, alpha: 0.35 });
    if (this.side === 'party')
      g.moveTo(-12 * u, 4 * u)
        .lineTo(-7 * u, -18 * u)
        .lineTo(7 * u, -18 * u)
        .lineTo(12 * u, 4 * u)
        .closePath();
    else
      g.moveTo(-14 * u, 2 * u)
        .lineTo(-9 * u, -8 * u)
        .lineTo(-13 * u, -20 * u)
        .lineTo(13 * u, -20 * u)
        .lineTo(9 * u, -8 * u)
        .lineTo(14 * u, 2 * u)
        .closePath();
    g.fill(body).stroke({ color: dark, width: 2 * u });
    g.circle(0, -25 * u, 9 * u)
      .fill(this.side === 'party' ? 0xf2d7bd : body)
      .stroke({ color: dark, width: 2 * u });
    this.addChild(g);
  }
}

import { GridMovement, Sprite } from '@blacklight/core';

/** Someone who walks on the grid: shows the animation of where they look. */
export class Person extends Sprite {
  override update(): void {
    const grid = this.behavior(GridMovement);
    if (!grid) return;
    const { facing, moving } = grid;
    const side = facing === 'left' || facing === 'right';
    this.flipX = facing === 'left';
    this.play(`${moving ? 'walk' : 'idle'}-${side ? 'side' : facing}`);
  }
}

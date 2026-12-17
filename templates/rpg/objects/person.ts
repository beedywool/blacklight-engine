import { GridMovement, Sprite } from '@blacklight/core';

/** Someone who walks on the grid, seen from the side they look to. */
export class Person extends Sprite {
  override update(): void {
    const grid = this.behavior(GridMovement);
    if (!grid) return;
    const { facing, moving } = grid;
    // On an isometric map a step is diagonal ('downright'): the side view serves both.
    const side = /left|right/.test(facing);
    this.flipX = facing.includes('left');
    this.play(`${moving ? 'walk' : 'idle'}-${side ? 'side' : facing}`);
  }
}

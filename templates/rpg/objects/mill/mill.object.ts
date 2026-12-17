import { Sprite } from '@blacklight/core';
import anims from './mill.anim.json';

/** The mill of Thistledown. It turns again once the wind is back. */
export default class Mill extends Sprite {
  static override animations = anims;
  static override collision = { solid: true };
  /** Turns whatever the story says: the one of the title screen. */
  windy = false;

  override update(): void {
    this.play(this.windy || this.game.state.is('wind-back') ? 'turn' : 'still');
  }
}

import { Sprite } from '@blacklight/core';
import anims from './dustling.anim.json';

export default class Dustling extends Sprite {
  static override animations = anims;
}

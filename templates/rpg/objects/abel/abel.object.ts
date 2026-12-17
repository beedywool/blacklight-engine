import { Person } from '../person';
import anims from './abel.anim.json';

export default class Abel extends Person {
  static override animations = anims;
}

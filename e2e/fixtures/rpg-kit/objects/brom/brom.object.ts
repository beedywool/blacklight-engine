import anims from './brom.anim.json';
import { Person } from '../../people';

export default class Brom extends Person {
  static override animations = anims;
}

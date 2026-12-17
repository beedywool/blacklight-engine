import anims from './pip.anim.json';
import { Person } from '../../people';

export default class Pip extends Person {
  static override animations = anims;
}

import anims from './orla.anim.json';
import { Person } from '../../people';

export default class Orla extends Person {
  static override animations = anims;
}

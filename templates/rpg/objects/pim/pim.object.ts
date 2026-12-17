import { Person } from '../person';
import anims from './pim.anim.json';

export default class Pim extends Person {
  static override animations = anims;
}

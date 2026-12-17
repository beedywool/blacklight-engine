import { Person } from '../person';
import anims from './sela.anim.json';

export default class Sela extends Person {
  static override animations = anims;
}

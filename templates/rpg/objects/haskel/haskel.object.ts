import { Person } from '../person';
import anims from './haskel.anim.json';

export default class Haskel extends Person {
  static override animations = anims;
}

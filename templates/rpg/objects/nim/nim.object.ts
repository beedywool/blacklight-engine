import { Person } from '../person';
import anims from './nim.anim.json';

export default class Nim extends Person {
  static override animations = anims;
}

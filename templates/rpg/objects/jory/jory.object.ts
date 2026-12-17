import { Person } from '../person';
import anims from './jory.anim.json';

export default class Jory extends Person {
  static override animations = anims;
}

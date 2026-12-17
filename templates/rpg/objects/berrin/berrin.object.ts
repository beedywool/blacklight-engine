import { Person } from '../person';
import anims from './berrin.anim.json';

export default class Berrin extends Person {
  static override animations = anims;
}

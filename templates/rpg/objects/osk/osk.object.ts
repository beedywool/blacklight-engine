import { Person } from '../person';
import anims from './osk.anim.json';

export default class Osk extends Person {
  static override animations = anims;
}

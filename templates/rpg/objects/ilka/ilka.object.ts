import { behaviors } from '@blacklight/core';
import { rpgBehaviors } from '@blacklight/rpg';
import { Person } from '../person';
import anims from './ilka.anim.json';

/** The hero: the player walks her with the arrows, the stick or a tap. */
export default class Ilka extends Person {
  static override animations = anims;
  static override behaviors = [rpgBehaviors.hero({ speed: 6 }), behaviors.interactor()];
}

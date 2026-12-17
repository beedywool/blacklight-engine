import { behaviors } from '@blacklight/core';
import { rpgBehaviors } from '@blacklight/rpg';
import anims from './noor.anim.json';
import { Person } from '../../people';

export default class Noor extends Person {
  static override animations = anims;
  static override behaviors = [rpgBehaviors.hero({ speed: 5 }), behaviors.interactor()];
}

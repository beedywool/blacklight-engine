import { behaviors } from '@blacklight/core';
import { rpgBehaviors } from '@blacklight/rpg';
import anims from './hero.anim.json';
import { Person } from '../../people';

export default class Hero extends Person {
  static override animations = anims;
  static override behaviors = [rpgBehaviors.hero({ speed: 6 }), behaviors.interactor()];
}

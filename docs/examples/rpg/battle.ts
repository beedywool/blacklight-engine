// Arrows, Enter and Escape, the mouse, touch or a gamepad. Ember burns the moth's weakness: one more
// turn. Change `view` to 'first-person', `oneMore` to false, or the numbers of the skills.
import { Graphics, Scene } from '@blacklight/core';
import {
  defineActors,
  defineElements,
  defineEnemies,
  defineItems,
  defineRpg,
  defineSkills,
  defineStatuses,
  type ActorName,
} from '@blacklight/rpg';
import { createBattle, memberUnit } from '@blacklight/rpg/battle';
import { playBattle } from '@blacklight/rpg/ui';

const rpg = defineRpg({
  elements: defineElements({ fire: { name: 'Fire' }, wind: { name: 'Wind' } }),
  statuses: defineStatuses({
    poison: { name: 'Poison', duration: 3, everyTurn: { hpPercent: -8 } },
  }),
  skills: defineSkills({
    ember: {
      name: 'Ember',
      description: 'A spark that burns one enemy.',
      element: 'fire',
      cost: { mp: 4 },
      target: 'enemy',
      effects: [{ type: 'damage', stat: 'magic', power: 120 }],
    },
    gale: {
      name: 'Gale',
      description: 'Wind cuts every enemy.',
      element: 'wind',
      cost: { mp: 6 },
      target: 'all-enemies',
      effects: [{ type: 'damage', stat: 'magic', power: 70 }],
    },
    mend: {
      name: 'Mend',
      description: 'Closes the wounds of one ally.',
      cost: { mp: 3 },
      target: 'ally',
      effects: [{ type: 'heal', power: 200 }],
    },
    spores: {
      name: 'Spores',
      target: 'enemy',
      effects: [
        { type: 'damage', power: 50 },
        { type: 'status', status: 'poison', chance: 60 },
      ],
    },
  }),
  items: defineItems({
    potion: {
      name: 'Potion',
      description: 'Restores 30 HP.',
      use: { target: 'ally', effects: [{ type: 'heal', amount: 30 }] },
    },
  }),
  actors: defineActors({
    noor: {
      name: 'Noor',
      stats: { maxHp: 62, maxMp: 24, attack: 14, defense: 8, magic: 14, resistance: 8, speed: 12 },
      skills: ['ember', 'gale'],
    },
    tam: {
      name: 'Tam',
      stats: { maxHp: 84, maxMp: 12, attack: 18, defense: 11, magic: 8, resistance: 6, speed: 8 },
      skills: ['mend'],
    },
  }),
  enemies: defineEnemies({
    moth: {
      name: 'Lamp moth',
      stats: { maxHp: 34, attack: 12, defense: 4, resistance: 3, speed: 9 },
      affinities: { fire: 'weak' },
      skills: ['spores'],
      ai: [{ action: 'attack', weight: 3 }, { skill: 'spores' }],
      experience: 12,
      money: 5,
      drops: [{ item: 'potion', chance: 50 }],
    },
    cairn: {
      name: 'Cairn',
      stats: { maxHp: 70, attack: 17, defense: 13, resistance: 4, speed: 4 },
      affinities: { wind: 'weak', fire: 'resist' },
      ai: [
        { action: 'guard', when: { hpBelow: 30 } },
        { action: 'attack', prefer: 'weakest' },
      ],
      experience: 30,
      money: 12,
    },
  }),
});

/** A new party member; a real game keeps them in its save. */
const recruit = (actor: ActorName) => {
  const { maxHp, maxMp = 0 } = rpg.actors[actor]!.stats;
  return {
    id: actor,
    actor,
    level: 1,
    experience: 0,
    hp: maxHp,
    mp: maxMp,
    skills: [],
    equipment: {},
    statuses: [],
  };
};

export default class Example extends Scene {
  override create() {
    this.spawn(Graphics)
      .draw.rect(0, 0, 1280, 720)
      .fill(0x0d0d12)
      .rect(0, 400, 1280, 320)
      .fill(0x17171f);
    void this.fight();
  }

  private async fight() {
    const battle = createBattle(rpg, {
      seed: this.random.int(0, 1e9),
      party: [memberUnit(rpg, recruit('noor')), memberUnit(rpg, recruit('tam'))],
      enemies: ['moth', 'cairn', 'moth'],
      items: { potion: 2 },
      oneMore: true,
    });
    await playBattle(this, battle, { view: 'party', background: 'transparent' });
    this.after(300, () => void this.fight());
  }
}

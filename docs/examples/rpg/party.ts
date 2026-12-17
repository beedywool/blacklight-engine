// Enter opens the shop, Escape the party menu; or tap a word. Buy the saber, wear it, then press X to
// win a battle worth 30 experience. Change `growth`, `learns` or the prices.
import { Scene, Text } from '@blacklight/core';
import {
  defineActors,
  defineItems,
  defineRpg,
  defineShops,
  defineSkills,
  setupRpg,
  type Rpg,
} from '@blacklight/rpg';
import { PartyMenu, ShopScreen } from '@blacklight/rpg/ui';

const data = defineRpg({
  skills: defineSkills({
    ember: {
      name: 'Ember',
      cost: { mp: 4 },
      target: 'enemy',
      effects: [{ type: 'damage', stat: 'magic', power: 120 }],
    },
  }),
  items: defineItems({
    tonic: {
      name: 'Tonic',
      description: 'Gives back 25 HP.',
      price: 12,
      use: { target: 'ally', effects: [{ type: 'heal', amount: 25 }] },
    },
    saber: {
      name: 'Saber',
      description: 'Light and quick.',
      price: 60,
      equip: { slot: 'weapon', stats: { add: { attack: 6, speed: 2 } } },
    },
    hood: {
      name: 'Wool hood',
      description: 'Warm, if nothing else.',
      price: 25,
      equip: { slot: 'head', stats: { add: { defense: 3, speed: -1 } } },
    },
  }),
  actors: defineActors({
    noor: {
      name: 'Noor',
      stats: { maxHp: 40, maxMp: 10, attack: 12, defense: 8, magic: 9, speed: 10 },
      growth: { maxHp: 6, maxMp: 2, attack: 2, defense: 1, magic: 1.5, speed: 1 },
      learns: [{ level: 2, skill: 'ember' }],
    },
    bram: {
      name: 'Bram',
      stats: { maxHp: 55, attack: 14, defense: 11, speed: 6 },
      growth: { maxHp: 9, attack: 2, defense: 2, speed: 0.5 },
    },
  }),
});
const shops = defineShops({
  stall: { name: "Brom's stall", sells: ['tonic', 'hood', { item: 'saber', stock: 1 }] },
});

export default class Example extends Scene {
  private rpg!: Rpg;
  private label!: Text;

  override create() {
    this.rpg = setupRpg(this.game, {
      data,
      shops,
      start: { party: ['noor', { actor: 'bram', level: 2 }], money: 120, items: { tonic: 1 } },
      saveAnywhere: false,
    });
    // Someone is hurt, so that a tonic has something to do.
    this.rpg.party.update('noor', { hp: 12 });
    const button = (text: string, y: number, run: () => void) =>
      this.spawn(Text, { x: 640, y, text, style: { fontSize: 36, fill: '#ffffff' } }).on(
        'tap',
        run,
      );
    button('Enter: the shop', 220, () => this.shop());
    button('Escape: the menu', 300, () => this.menu());
    button('X: 30 experience', 380, () => this.train());
    this.label = this.spawn(Text, { x: 640, y: 480, text: '', style: { fontSize: 24 } });
  }

  override update() {
    if (this.input.pressed('confirm')) this.shop();
    if (this.input.pressed('pause')) this.menu();
    if (this.input.pressed('action')) this.train();
  }

  private shop() {
    this.ui.push(ShopScreen, { shop: 'stall' });
  }
  private menu() {
    this.ui.push(PartyMenu);
  }
  private train() {
    const ups = this.rpg.party.gainExperience(30);
    this.label.text = ups.map((up) => `${this.rpg.party.nameOf(up.id)}: level ${up.to}`).join('\n');
  }
}

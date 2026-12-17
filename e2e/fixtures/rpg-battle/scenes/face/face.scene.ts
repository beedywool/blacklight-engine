import { GameObject, Scene } from '@blacklight/core';
import { createBattle, type BattleResult } from '@blacklight/rpg/battle';
import { playBattle } from '@blacklight/rpg/ui';
import '@blacklight/rpg/style.css';
import { Graphics } from 'pixi.js';
import { member, rpg } from '../../data';
import { replayResult } from '../../replay';

declare global {
  interface Window {
    replayResult?: typeof replayResult;
    battleResult?: BattleResult;
    battleEvents?: string[];
  }
}

class Boss extends GameObject {
  override create() {
    this.addChild(
      new Graphics().circle(0, -60, 60).fill(0x8b5cf6).rect(-90, -20, 180, 20).fill(0x4c2f91),
    );
  }
}

/** `?view=first-person&foes=moth,golem&speed=4&objects` */
export default class Face extends Scene {
  override create(): void {
    window.replayResult = replayResult;
    const params = new URLSearchParams(location.search);
    const objects = params.has('objects');
    const boss = objects ? this.spawn(Boss, { x: 900, y: 330 }) : undefined;
    const battle = createBattle(rpg, {
      seed: params.get('seed') ?? 'face',
      oneMore: true,
      party: (params.get('party') ?? 'noor,tam,ilse')
        .split(',')
        .map((name) => member(name as 'noor')),
      enemies: (params.get('foes') ?? 'moth,golem,moth').split(',') as 'moth'[],
      items: { potion: 2 },
    });
    window.battleEvents = [];
    void playBattle(this, battle, {
      view: params.get('view') === 'first-person' ? 'first-person' : 'party',
      speed: Number(params.get('speed') ?? 1),
      ...(objects && {
        background: 'transparent',
        objects: (unit: string) => (unit === 'golem' ? boss : undefined),
      }),
      onEvent: (event) => void window.battleEvents!.push(event.type),
    }).then((result) => (window.battleResult = result));
  }
}

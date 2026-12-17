// Determinism: a fight restored mid-combo, mid-chase and mid-wave goes on exactly as it did, here
// and in a new scene; and two players fight the same wolves over a bad network.
import { Container } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { hotReplaceScene } from '../../core/src/debug/hot';
import { InputCodec } from '../../net/src/codec';
import { rollback, type SceneRollback } from '../../net/src/scene-rollback';
import { headlessScene, simulateMatch } from '../../net/src/testing';
import type { OnlineMatch } from '../../net/src/transport';
import { Arena, Hero, Waves, Wolf, hero, wolf } from './arena';
import { checkReplays, stateOf, testGame, testScene, type Keys } from './helpers';

/** Walks around and fights: jab, then a press in the cancel window, then seeds. */
const KEYS: Keys = [];
for (let i = 0; i < 40; i++) {
  const t = i * 60;
  const way = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'][i % 4]!;
  KEYS.push([t, way, true], [t + 25, way, false]);
  for (const at of [t + 30, t + 38]) KEYS.push([at, 'KeyX', true], [at + 2, 'KeyX', false]);
  KEYS.push([t + 4, 'Space', true], [t + 6, 'Space', false]);
}

describe('replays', () => {
  it('meets every situation worth restoring', async () => {
    const game = testGame();
    const scene = await testScene(Arena, { game });
    const seen = new Set<string>();
    let hits = 0;
    scene.events.on('hit', () => hits++);
    for (let step = 0; step < 2400; step++) {
      for (const [at, code, down] of KEYS)
        if (at === step) {
          if (down) game.input.keyDown(code);
          else game.input.keyUp(code);
        }
      scene.tick();
      seen.add(`hero ${hero.of(scene.find(Hero)!).attacking}`);
      for (const one of scene.findAll(Wolf)) seen.add(`wolf ${wolf.of(one).state}`);
      seen.add(`wave ${scene.find(Waves)!.number}`);
    }
    expect([...seen]).toEqual(
      expect.arrayContaining([
        'hero jab',
        'hero sweep',
        'hero seeds',
        'wolf patrol',
        'wolf chase',
        'wolf attack',
        'wave 2',
      ]),
    );
    expect(hits).toBeGreaterThan(20);
  });

  it('gives the same fight from any step', async () => {
    const from = [0, 1, 31, 35, 39, 44, 58, 97, 140, 233, 301, 402, 520, 611, 777];
    const states = await checkReplays(Arena, { steps: 960, from, keys: KEYS });
    expect(new Set(states).size).toBe(960);
  }, 60_000);
});

describe('hot reload', () => {
  it('goes on with the fight in the new scene', async () => {
    const game = testGame();
    const scene = await testScene(Arena, { game });
    Object.assign(game, { scene, world: new Container(), replaceScene: () => {}, overlays: [] });
    game.world.addChild(scene.stage);
    scene.tick(90);
    scene.press('KeyX', 8);
    const before = JSON.parse(stateOf(scene));
    expect(hero.of(scene.find(Hero)!).attacking).toBe('jab');
    class Arena2 extends Arena {}
    expect(await hotReplaceScene(game as never, 'test', Arena2 as never)).toBe('replaced');
    const next = game.scene as unknown as Arena;
    expect(next).toBeInstanceOf(Arena2);
    expect(JSON.parse(stateOf(next)).objects).toEqual(before.objects);
    const found = next.find(Hero)!;
    expect(hero.of(found).attacking).toBe('jab');
    for (let i = 0; i < 60; i++) {
      game.input.update();
      next.step(1 / 60);
    }
    expect(hero.of(found).attacking).toBeNull();
    expect(next.find(Waves)!.number).toBe(1);
  });
});

const INPUTS = new InputCodec({ buttons: ['left', 'right', 'up', 'down', 'action', 'jump'] });

class Duo extends Arena<{ match: OnlineMatch }> {
  net!: SceneRollback;
  override async create(params: { match: OnlineMatch }) {
    this.net = rollback(this as never, params.match, {
      inputs: INPUTS,
      sample: (player, frame) => {
        const beat = Math.floor(frame / (9 + player * 2)) % 8;
        return INPUTS.encode({
          right: beat < 2,
          down: beat === 2,
          left: beat === 4 || beat === 5,
          up: beat === 6,
          action: (frame + player) % 14 < 2,
          jump: (frame + player * 20) % 90 < 2,
        });
      },
    });
    await super.create(params);
    this.spawn(Hero, { x: 180, y: 260, player: 2 });
  }
}

describe('online', () => {
  it('stays in sync with rollback at 120 ms, with different settings on each machine', async () => {
    const result = await simulateMatch({
      players: 2,
      frames: 2400,
      network: { latency: 120, jitter: 30, loss: 0.02 },
      create: async (match) => {
        // One player has turned hit stop off.
        const game = testGame({ 'a11y.hitStop': match.self === 1 ? 0 : 1 });
        const scene = await headlessScene(Duo as never, 'duo', { match }, game);
        return {
          tick: () => {
            game.input.update();
            scene.step(1 / 60);
          },
          session: (scene as unknown as Duo).net.session,
        };
      },
    });
    expect(result.desyncs).toEqual([]);
    expect(result.agreedFrames).toBeGreaterThan(60);
    expect(result.stats.every((s) => s.rollbacks > 20)).toBe(true);
  }, 60_000);
});

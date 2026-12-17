// REP-01 online: a recorded rollback match replays alone, without the network, to the state every
// machine agreed on; players who left are gone in it too, and names are not written.
import { GameObject, playReplay, recordReplay, Scene, type Game } from '@blacklight/core';
import type { ReplayRecorder } from '@blacklight/core';
import { expect, it } from 'vitest';
import { InputCodec } from '../src/codec';
import { rollback, type SceneRollback } from '../src/scene-rollback';
import { headlessGame, headlessScene, simulateMatch } from '../src/testing';
import type { OnlineMatch } from '../src/transport';

const INPUTS = new InputCodec({ buttons: ['right', 'action'], analog: ['left'] });
const bot = (player: number, frame: number) => {
  const phase = Math.floor(frame / (5 + player)) % 4;
  return INPUTS.encode({ right: phase > 0, action: phase === 2, left: phase === 3 ? 0.3 : 0 });
};

class Racer extends GameObject {
  static override hitbox = { type: 'circle' as const, radius: 6 };
  jumps = 0;
  ghost = 0;
  override update(): void {
    const { net } = this.scene as unknown as Race;
    if (!net.connected(this.player)) this.ghost++;
    this.x += this.input.value('right') * 2 - this.input.value('left');
    if (this.input.pressed('action')) this.jumps += this.scene.random.int(1, 9) + net.frame;
  }
}

class Race extends Scene<{ match: OnlineMatch }> {
  net!: SceneRollback;
  replay!: ReplayRecorder;
  override create({ match }: { match: OnlineMatch }) {
    this.replay = recordReplay(this);
    this.net = rollback(this, match, { inputs: INPUTS, sample: bot });
    for (const p of match.players) this.spawn(Racer, { y: p.number * 8, player: p.number });
  }
}

const text = (scene: Scene<never>) => JSON.stringify({ ...scene.snapshot(), memory: undefined });

/** A headless game that can change scene. */
function player(): Game {
  const game = headlessGame() as unknown as Record<string, unknown>;
  return Object.assign(game, {
    sceneNames: ['race'],
    pause() {},
    goto: (name: string, params: unknown) =>
      headlessScene(Race, name, params, game as unknown as Game).then(() => {}),
  }) as unknown as Game;
}

it('replays a match with rollbacks and a player who leaves', async () => {
  const scenes: Race[] = [];
  const result = await simulateMatch({
    players: 4,
    frames: 700,
    // Without loss or jitter: the simulated network tells of a leave at once, unlike the relay.
    network: { latency: 110 },
    create: async (match) => {
      const game = headlessGame();
      const scene = await headlessScene(Race, 'race', { match }, game);
      scenes.push(scene);
      return {
        tick: () => {
          game.input.update();
          scene.step(game.time.dt);
        },
        session: scene.net.session,
      };
    },
    onTick: (frame, _instances, network) => {
      if (frame === 400) network.disconnect(4);
    },
  });
  expect(result.desyncs).toEqual([]);
  expect(result.stats[0]!.rollbacks).toBeGreaterThan(20);
  const live = scenes[0]!;
  const replay = live.replay.finish();
  expect(JSON.stringify(replay)).not.toContain('"transport"');
  expect((replay.params as { match: OnlineMatch }).match.players[2]!.name).toBe('Player 3');
  expect(replay.marks).toHaveLength(1);

  const watched = await playReplay(player(), replay, { paused: true });
  // Every confirmed checksum of the match, then the last state. Object fields restored by a
  // rollback keep their order, so the texts are comparable.
  const confirmed = [...live.net.session.checksums.keys()];
  expect(confirmed.length).toBeGreaterThan(15);
  const { session } = live.net;
  for (const frame of confirmed) {
    await watched.seekStep(frame);
    const { checksum } = await import('../src/checksum');
    const { SnapshotText } = await import('../src/scene-rollback');
    expect(checksum(new SnapshotText().of(watched.scene.snapshot()))).toBe(
      session.checksums.get(frame),
    );
  }
  await watched.seekStep(replay.steps);
  expect(text(watched.scene)).toBe(text(live));
  const left = watched.scene.findAll(Racer).find((r) => r.player === 4)!;
  expect(left.ghost).toBeGreaterThan(100);
  expect((watched.scene as unknown as Race).net.connected(4)).toBe(false);
  expect((watched.scene as unknown as Race).net.connected(1)).toBe(true);
});

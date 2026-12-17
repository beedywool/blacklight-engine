// OPT-07 under the network: sharing records between snapshots changes neither the checksums nor the
// text sent to other machines, with rollbacks, 4 and 8 players.
import { GameObject, Scene } from '@blacklight/core';
import { describe, expect, it } from 'vitest';
import { stableStringify } from '../src/checksum';
import { InputCodec } from '../src/codec';
import { rollback, SnapshotText, type SceneRollback } from '../src/scene-rollback';
import { headlessGame, headlessScene, simulateMatch } from '../src/testing';
import type { OnlineMatch } from '../src/transport';

const INPUTS = new InputCodec({ buttons: ['left', 'right', 'action'] });

class Shot extends GameObject {
  static override hitbox = { type: 'circle' as const, radius: 3 };
  static override collision = { layer: 'shot' };
  life = 40;
  override update(): void {
    this.y += 4;
    if (--this.life <= 0) this.destroy();
  }
  override onCollide(other: GameObject): void {
    if (other instanceof Crate && other.hp > 0) {
      other.hp--;
      other.hits.push(this.player);
      this.destroy();
    }
  }
}
class Crate extends GameObject {
  static override hitbox = { type: 'box' as const, width: 14, height: 14 };
  static override collision = { layer: 'crate' };
  hp = 6;
  hits: number[] = [];
}
class Hero extends GameObject {
  shots = 0;
  override update(): void {
    this.x += this.input.value('right') * 3 - this.input.value('left') * 3;
    if (this.input.pressed('action')) {
      this.shots++;
      this.scene.spawn(Shot, {
        x: this.x + this.scene.random.int(-2, 2),
        y: 10,
        player: this.player,
      });
    }
  }
}
class Range extends Scene<{ match: OnlineMatch }> {
  net!: SceneRollback;
  override create({ match }: { match: OnlineMatch }) {
    this.net = rollback(this, match, { inputs: INPUTS, sample: bot });
    for (let i = 0; i < 30; i++)
      this.spawn(Crate, { x: (i % 10) * 18, y: 60 + Math.floor(i / 10) * 20 });
    for (const p of match.players) this.spawn(Hero, { x: p.number * 20, player: p.number });
  }
}
function bot(player: number, frame: number): Uint8Array {
  const phase = Math.floor(frame / (4 + player)) % 5;
  return INPUTS.encode({ right: phase < 2, left: phase === 3, action: phase % 2 === 1 });
}

const run = (players: number, shared: boolean) =>
  simulateMatch({
    players,
    frames: 900,
    seed: `shared-${players}`,
    network: { latency: 110, jitter: 40, loss: 0.04, duplicate: 0.02 },
    create: async (match) => {
      const game = headlessGame();
      const scene = await headlessScene(Range, 'range', { match }, game);
      const snapshot = scene.snapshot.bind(scene);
      const text = new SnapshotText();
      scene.snapshot = (previous) => {
        const full = snapshot();
        if (!shared) return full;
        const next = snapshot(previous);
        if (scene.steps % 25 === 0) {
          const whole = stableStringify({ ...full, memory: undefined });
          expect(text.of(next)).toBe(whole);
        }
        return next;
      };
      return {
        tick: () => {
          game.input.update();
          scene.step(game.time.dt);
        },
        session: scene.net.session,
      };
    },
  });

describe('shared snapshots in a match', () => {
  it.each([4, 8])('%i players: same checksums and rollbacks as full snapshots', async (players) => {
    const full = await run(players, false);
    const shared = await run(players, true);
    expect(shared.desyncs).toEqual([]);
    expect(shared.checksums).toEqual(full.checksums);
    expect(shared.stats.map((s) => s.replayedFrames)).toEqual(
      full.stats.map((s) => s.replayedFrames),
    );
    expect(shared.stats.every((s) => s.rollbacks > 20)).toBe(true);
    expect(shared.agreedFrames).toBeGreaterThan(20);
  });
});

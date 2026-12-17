// REP-01, REP-02: a replay gives the recorded run again, at any speed, from any time; other versions
// and damaged files are refused.
import { describe, expect, it, vi } from 'vitest';
import type { Game } from '../src/game';
import { InputManager } from '../src/input/input';
import { GameObject } from '../src/objects/game-object';
import { Random } from '../src/random';
import { parseReplay, ReplayError, type Replay } from '../src/replay-file';
import { playReplay, recorderOf, recordReplay, type ReplayRecorder } from '../src/replay';
import { Scene } from '../src/scene';
import { GameState } from '../src/state';

class Ball extends GameObject {
  static override hitbox = { type: 'circle' as const, radius: 6 };
  trail: number[] = [];
  override update(): void {
    this.x += this.input.value('right') * 2 - this.input.value('left');
    if (this.input.pressed('action')) {
      this.y += this.scene.random.int(1, 50);
      this.scene.audio.play('boing');
    }
  }
}

class Hidden {
  count = 0;
}

class Field extends Scene<{ balls: number }> {
  replay!: ReplayRecorder;
  score = { points: 0 };
  clicks: number[] = [];
  jitter = 0;
  /** An instance of a class: snapshots leave it out. */
  hidden = new Hidden();
  static useHidden = false;
  static noise: (() => number) | undefined;
  static tween = false;
  override create({ balls }: { balls: number }): void {
    this.replay = recordReplay(this);
    this.jitter = this.game.random.next();
    for (let i = 0; i < balls; i++) this.spawn(Ball, { x: this.random.int(0, 300), y: i * 20 });
  }
  override update(): void {
    const ball = this.findAll(Ball)[0];
    if (this.steps % 50 === 0) {
      this.score.points += this.random.int(1, 6);
      this.game.state.set('coins', (this.game.state.get('coins') as number) + 1);
      this.replay.mark('tick', { points: this.score.points });
      if (Field.tween) this.tweens.add(this, { jitter: this.jitter + 1 }, { duration: 2000 });
    }
    if (this.game.input.pointer.pressed) {
      this.clicks.push(this.game.input.pointer.x, this.game.input.touches.size);
      this.spawn(Ball, { x: this.game.input.pointer.x, y: this.game.input.pointer.y });
      if (this.objects.length > 12) this.objects[0]!.destroy();
    }
    if (ball) ball.trail = [...ball.trail.slice(-3), ball.x + this.jitter];
    if (Field.useHidden && this.random.chance(0.2)) this.hidden.count++;
    if (Field.useHidden) for (const o of this.objects) o.rotation = this.hidden.count;
    if (Field.noise && this.steps === 230) for (const o of this.objects) o.x += Field.noise();
    if (this.input.pressed('pause')) void this.goto('title');
  }
}

class Plain extends Scene {}

const classes = new Map<string, typeof GameObject>([['Ball', Ball]]);

function makeGame(seed: string, version = '1.2.0') {
  const sounds: string[] = [];
  const saved: unknown[] = [];
  const visited: string[] = [];
  const save = {
    data: {} as Record<string, unknown>,
    slot: undefined,
    playTime: 3,
    save: async () => void saved.push(save.data),
    onReplaced: undefined as (() => void) | undefined,
  };
  const state = new GameState<{ coins: number }>(save as never);
  save.onReplaced = () => state.refresh();
  state.define({ coins: 0 });
  const scenes: Record<string, new () => Scene<never>> = { field: Field, plain: Plain } as never;
  const game = {
    config: {
      id: 'dev.test',
      version,
      resolution: { width: 640, height: 360, mode: 'extend', pixelArt: false },
      tickRate: 60,
    },
    random: new Random(seed),
    input: new InputManager({}, undefined, () => []),
    settings: { get: () => undefined },
    audio: { updateListener() {}, play: (key: string) => void sounds.push(key) },
    sheets: { get: () => undefined },
    textResolution: 1,
    time: { dt: 1 / 60, scale: 1 },
    sceneNames: Object.keys(scenes),
    rememberClass: () => {},
    objectClass: (name: string) => classes.get(name),
    save,
    state,
    pause: () => {},
    scene: undefined as Scene<never> | undefined,
    async goto(name: string, params: never) {
      visited.push(name);
      if (!scenes[name]) return;
      game.scene?.dispose();
      const scene = new scenes[name]();
      scene.init(game as unknown as Game, name);
      await scene.start(params);
      game.scene = scene;
    },
    async overlay() {},
  };
  return { game: game as unknown as Game, sounds, saved, visited, save, state };
}

const text = (scene: Scene<never>) => JSON.stringify({ ...scene.snapshot(), memory: undefined });

/** Plays `steps` steps with keys, sticks and clicks drawn from a seed. */
async function live(seed: string, steps: number) {
  const { game, state } = makeGame(seed);
  state.set('coins', 7);
  await game.goto('field', { balls: 4 });
  const scene = game.scene as unknown as Field;
  const random = new Random(`${seed}:hands`);
  const states: string[] = [text(scene as never)];
  const scores = [scene.score.points];
  for (let i = 0; i < steps; i++) {
    const input = game.input;
    const code = random.pick(['ArrowLeft', 'ArrowRight', 'KeyX', 'KeyX']);
    if (random.chance(0.15)) input.keyDown(code);
    if (random.chance(0.3)) input.keyUp(code);
    input.player(1).virtual.set('right', random.chance(0.5) ? random.next() : 0);
    const at = { x: random.float(0, 640), y: random.float(0, 360) };
    if (random.chance(0.05)) input.pointerDown(1, 'touch', 0, at);
    if (random.chance(0.1)) input.pointerUp(1, 'touch', 0, at);
    input.update();
    scene.step(1 / 60);
    states.push(text(scene as never));
    scores.push(scene.score.points);
  }
  const replay = parseReplay(JSON.stringify(scene.replay.finish()));
  return { replay, states, scores, scene, game };
}

const field = (scene: Scene<never>) => scene as unknown as Field;

describe('recording and playing a scene', () => {
  it.each(['a', 'b', 'c'])('gives the same states at every step (seed %s)', async (seed) => {
    const run = await live(seed, 900);
    const { game, sounds, state } = makeGame('another seed');
    state.set('coins', 100);
    const player = await playReplay(game, run.replay);
    const diverged = vi.fn();
    const end = vi.fn();
    player.events.on('diverged', diverged);
    player.events.on('end', end);
    expect(text(player.scene)).toBe(run.states[0]);
    for (let i = 1; i <= 900; i++) {
      // The hands of who watches do not reach the scene.
      game.input.keyDown('ArrowRight');
      game.input.update();
      player.scene.step(1 / 60);
      expect(text(player.scene)).toBe(run.states[i]);
      expect(game.input.player(1).held('right')).toBe(true);
    }
    expect(field(player.scene).clicks).toEqual(run.scene.clicks);
    expect(sounds.length).toBeGreaterThan(5);
    expect(diverged).not.toHaveBeenCalled();
    expect(end).toHaveBeenCalledTimes(1);
    expect(player.paused).toBe(true);
    player.scene.step(1 / 60);
    expect(text(player.scene)).toBe(run.states[900]);
    expect(state.get('coins')).toBe(7 + 18);
    player.stop();
    expect(state.get('coins')).toBe(100);
    expect(player.marks.length).toBe(18);
  });

  it('jumps forward and back to the exact state, with and without keyframes', async () => {
    for (const tween of [false, true]) {
      Field.tween = tween;
      try {
        const run = await live('seek', 1000);
        const { game, sounds } = makeGame('x');
        const player = await playReplay(game, run.replay, { paused: true });
        const score = field(player.scene).score;
        for (const step of [700, 130, 999, 305, 0, 1000, 640, 641, 20]) {
          await player.seekStep(step);
          expect(player.position).toBe(step);
          expect(text(player.scene)).toBe(run.states[step]);
          expect(field(player.scene).score.points).toBe(run.scores[step]);
        }
        // Objects of the scene the UI may watch are kept when a keyframe is used.
        if (!tween) {
          await player.seekStep(900);
          await player.seekStep(650);
          const same = field(player.scene).score;
          await player.seekStep(610);
          expect(field(player.scene).score).toBe(same);
          expect(same).toBe(score);
        }
        expect(sounds).toEqual([]);
        await player.seek(2);
        expect(player.time).toBe(2);
        expect(player.duration).toBeCloseTo(1000 / 60);
        expect(player.paused).toBe(true);
      } finally {
        Field.tween = false;
      }
    }
  });

  it('starts again from the beginning when a keyframe misses something', async () => {
    Field.useHidden = true;
    try {
      const run = await live('hidden', 1000);
      const { game } = makeGame('x');
      const player = await playReplay(game, run.replay, { paused: true });
      const diverged = vi.fn();
      player.events.on('diverged', diverged);
      await player.seekStep(1000);
      await player.seekStep(800);
      expect(text(player.scene)).toBe(run.states[800]);
      await player.seekStep(500);
      expect(text(player.scene)).toBe(run.states[500]);
      expect(diverged).not.toHaveBeenCalled();
    } finally {
      Field.useHidden = false;
    }
  });

  it('pauses, slows down and speeds up', async () => {
    const run = await live('speed', 300);
    const { game } = makeGame('x');
    const player = await playReplay(game, run.replay, { speed: 4 });
    const tick = (n: number) => {
      for (let i = 0; i < n; i++) player.scene.step(1 / 60);
    };
    tick(10);
    expect(player.position).toBe(40);
    player.speed = 1.5;
    tick(10);
    expect(player.position).toBe(55);
    player.pause();
    tick(10);
    expect(player.position).toBe(55);
    await player.resume();
    player.speed = 0.5;
    expect(game.time.scale).toBe(0.5);
    tick(5);
    expect(player.position).toBe(60);
    expect(text(player.scene)).toBe(run.states[60]);
    player.speed = 100;
    expect(player.speed).toBe(16);
    tick(60);
    expect(player.paused).toBe(true);
    await player.resume();
    expect(player.position).toBe(0);
    expect(() => (player.speed = NaN)).toThrow(/number/);
    player.stop();
    expect(game.time.scale).toBe(1);
  });

  it('keeps the save, the scene and the state of who watches', async () => {
    const run = await live('guard', 200);
    const { game, saved, visited, save } = makeGame('x');
    save.data.name = 'mine';
    const player = await playReplay(game, run.replay);
    void game.goto('title' as never);
    await game.save.save();
    save.data.name = 'changed';
    expect(visited).toEqual(['field']);
    expect(saved).toEqual([]);
    player.stop();
    player.stop();
    expect(save.data.name).toBe('mine');
    await game.goto('title' as never);
    expect(visited).toEqual(['field', 'title']);
    await game.save.save();
    expect(saved.length).toBe(1);
  });

  it('says when the scene no longer follows the recording', async () => {
    Field.noise = () => 0.25;
    const run = await live('noise', 400).finally(() => (Field.noise = undefined));
    const { game } = makeGame('x');
    const player = await playReplay(game, run.replay);
    const diverged = vi.fn();
    player.events.on('diverged', diverged);
    for (let i = 0; i < 400; i++) player.scene.step(1 / 60);
    expect(diverged).toHaveBeenCalledExactlyOnceWith({ step: 240 });
  });

  it('tells the scene that it is watched, and writes nothing then', async () => {
    const run = await live('flag', 100);
    expect(run.scene.replay.playing).toBe(false);
    const { game } = makeGame('x');
    const player = await playReplay(game, run.replay);
    const recorder = recorderOf(player.scene)!;
    expect(recorder.playing).toBe(true);
    recorder.mark('extra');
    expect(recorder.finish()).toBe(run.replay);
    expect(recorder.steps).toBe(100);
  });

  it('follows a scene that goes back in time and drops what was undone', async () => {
    const { game } = makeGame('back');
    await game.goto('field', { balls: 2 });
    const scene = game.scene!;
    const step = (key: string, n: number) => {
      game.input.keyDown(key);
      for (let i = 0; i < n; i++) {
        game.input.update();
        scene.step(1 / 60);
      }
      game.input.keyUp(key);
    };
    step('ArrowRight', 30);
    const before = scene.snapshot();
    step('ArrowRight', 60);
    scene.restore(before);
    step('ArrowLeft', 110);
    const replay = field(scene).replay.finish();
    expect(replay.steps).toBe(140);
    const player = await playReplay(makeGame('x').game, replay, { paused: true });
    await player.seekStep(140);
    expect(player.scene.findAll(Ball)[0]!.x).toBe(scene.findAll(Ball)[0]!.x);
  });

  it('refuses to start late or to finish a recording without its beginning', async () => {
    const { game } = makeGame('late');
    await game.goto('plain');
    game.scene!.step(1 / 60);
    expect(() => recordReplay(game.scene!)).toThrow(/first in create/);
    await game.goto('field', { balls: 1 });
    game.scene!.steps = 40;
    game.scene!.step(1 / 60);
    expect(() => field(game.scene!).replay.finish()).toThrow(/joined after the start/);
  });
});

describe('refusals', () => {
  const code = (run: () => unknown) => {
    try {
      run();
    } catch (error) {
      return error instanceof ReplayError ? error.code : error;
    }
    return undefined;
  };

  it('explains a replay of another version, game, rate or scene', async () => {
    const { replay } = await live('v', 10);
    const { game } = makeGame('x', '1.3.0');
    const refused = (r: Replay, g = game) => playReplay(g, r).catch((e: ReplayError) => e);
    const error = (await refused(replay)) as ReplayError;
    expect(error.code).toBe('version');
    expect(error.message).toContain('version 1.2.0');
    expect(error.message).toContain('version 1.3.0');
    await expect(playReplay(game, replay, { compatible: ['1.2.0'] })).resolves.toBeDefined();
    const same = makeGame('x').game;
    expect(((await refused({ ...replay, game: 'other' }, same)) as ReplayError).code).toBe('game');
    expect(((await refused({ ...replay, tickRate: 30 }, same)) as ReplayError).code).toBe(
      'tick-rate',
    );
    expect(((await refused({ ...replay, scene: 'gone' }, same)) as ReplayError).code).toBe('scene');
    const plain = (await refused({ ...replay, scene: 'plain' }, same)) as ReplayError;
    expect(plain.code).toBe('not-recorded');
    // A refusal leaves the game as it was.
    await same.goto('field', { balls: 1 });
    expect(field(same.scene!).replay.playing).toBe(false);
  });

  it('checks every field of a file', async () => {
    const { replay } = await live('f', 60);
    const bad: [string | object, string][] = [
      ['{', 'invalid'],
      [{}, 'invalid'],
      [{ ...replay, format: 2 }, 'format'],
      [{ ...replay, game: 3 }, 'invalid'],
      [{ ...replay, tickRate: 0 }, 'invalid'],
      [{ ...replay, steps: 1e12 }, 'invalid'],
      [{ ...replay, steps: 61 }, 'invalid'],
      [{ ...replay, random: [1, 2, 3] }, 'invalid'],
      [{ ...replay, state: [] }, 'invalid'],
      [{ ...replay, settings: { 'a11y.hitStop': 'x' } }, 'invalid'],
      [{ ...replay, actions: [1] }, 'invalid'],
      [{ ...replay, frames: [{ a: [[9, 0, 1, 1]] }] }, 'invalid'],
      [{ ...replay, frames: [{ a: [[1, 99, 1, 1]] }] }, 'invalid'],
      [{ ...replay, frames: [{ p: [0, 0, 8, 0] }] }, 'invalid'],
      [{ ...replay, runs: [999, 60] }, 'invalid'],
      [{ ...replay, runs: [0] }, 'invalid'],
      [{ ...replay, checks: [[1]] }, 'invalid'],
      [{ ...replay, marks: [{ step: 1 }] }, 'invalid'],
    ];
    for (const [file, expected] of bad) expect(code(() => parseReplay(file))).toBe(expected);
    expect(parseReplay(replay)).toBe(replay);
  });
});

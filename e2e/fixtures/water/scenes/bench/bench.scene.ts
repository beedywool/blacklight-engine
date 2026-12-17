import { Graphics, Scene } from '@blacklight/core';
import { physics } from '@blacklight/physics';
import { ParticleFluid, WaterSurface } from '@blacklight/physics/water';

const WARMUP_MS = 2000;
const MEASURE_MS = 4000;
const BURSTS = 20;
const BURST_FRAMES = 20;

/** What is measured, from `?bench=`. */
export type WaterBenchMode = 'empty' | 'surface' | 'bodies' | 'fluid-smooth' | 'fluid-simple';

/** Result of one run (`data-bench` on the game element). */
export interface WaterBenchResult {
  mode: WaterBenchMode;
  /** Particles of the fluid at the end. */
  particles: number;
  /** Displayed frames per second over the window. */
  fps: number;
  /** Frame rate of the slowest 1 % of frames. */
  low1Fps: number;
  /** Median time of one fixed step, without drawing. */
  stepMs: number;
  /** Median main-thread time of one step, the scene's draw and Pixi's render. */
  frameMs: number;
}

const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]!;
const round = (value: number, digits = 2) => Number(value.toFixed(digits));

class Crate extends Graphics {
  static override hitbox = { type: 'box' as const, x: -20, y: -12, width: 40, height: 24 };
  static override behaviors = [physics.body({ density: 0.4 })];
  override create() {
    this.draw.rect(-20, -12, 40, 24).fill(0xc98f4e);
  }
}

/** Water benchmark (e2e/bench-water.spec.ts), opened with `?bench=<mode>`. */
export default class Bench extends Scene<{ mode: WaterBenchMode; max: number }> {
  private fluid: ParticleFluid | undefined;
  private surface: WaterSurface | undefined;
  private max = 0;

  override create({ mode, max }: { mode: WaterBenchMode; max: number }) {
    this.max = max;
    this.spawn(Graphics, { zIndex: -10 }).draw.rect(0, 0, 1280, 720).fill(0x16181d);
    if (mode === 'surface' || mode === 'bodies')
      this.surface = this.spawn(WaterSurface, { y: 400, zIndex: 10, options: { depth: 320 } });
    if (mode === 'bodies')
      this.spawnMany(Crate, 50, (i) => ({ x: 50 + (i % 25) * 48, y: 250 + (i % 2) * 60 }));
    if (mode === 'fluid-smooth' || mode === 'fluid-simple') {
      for (const [x, y, width, height] of [
        [300, 660, 720, 60],
        [300, 200, 30, 460],
        [990, 200, 30, 460],
      ] as const) {
        const wall = this.spawn(Graphics, { x, y, hitbox: { type: 'box', width, height } });
        wall.draw.rect(0, 0, width, height).fill(0x4a4a4a);
        wall.collision.solid = true;
      }
      this.fluid = this.spawn(ParticleFluid, {
        options: { max, spacing: 11, quality: mode === 'fluid-smooth' ? 'smooth' : 'simple' },
      });
      this.fluid.fill({ x: 340, y: 60, width: 640, height: 590 });
    }
    void this.measure(mode);
  }

  override update() {
    // Keeps everything moving: a splash every half second, a drain at the bottom feeding the top.
    if (this.steps % 30 === 0) this.surface?.splash(this.random.float(50, 1230), 500, 40);
    if (this.fluid) {
      if (this.fluid.count >= this.max) this.fluid.drain({ x: 950, y: 640, width: 40, height: 20 });
      this.fluid.pour({ x: 420, y: 60, width: 160, count: 8, velocity: { x: 0, y: 300 } });
    }
  }

  private async measure(mode: WaterBenchMode) {
    const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
    const { game } = this;
    const intervals: number[] = [];
    let last = await nextFrame();
    const start = last + WARMUP_MS;
    while (last < start + MEASURE_MS) {
      const now = await nextFrame();
      if (last >= start) intervals.push(now - last);
      last = now;
    }
    game.pause();
    const steps: number[] = [];
    const frames: number[] = [];
    for (let i = 0; i < BURSTS; i++) {
      // Lets a software renderer finish the previous burst.
      await nextFrame();
      await nextFrame();
      let from = performance.now();
      for (let n = 0; n < BURST_FRAMES; n++) this.step(game.time.dt);
      steps.push((performance.now() - from) / BURST_FRAMES);
      from = performance.now();
      for (let n = 0; n < BURST_FRAMES; n++) {
        game.step(1);
        game.app.render();
      }
      frames.push((performance.now() - from) / BURST_FRAMES);
    }
    const slowest = [...intervals]
      .sort((a, b) => b - a)
      .slice(0, Math.max(1, Math.ceil(intervals.length / 100)));
    const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
    const result: WaterBenchResult = {
      mode,
      particles: this.fluid?.count ?? 0,
      fps: round(1000 / mean(intervals), 1),
      low1Fps: round(1000 / mean(slowest), 1),
      stepMs: round(median(steps), 3),
      frameMs: round(median(frames), 3),
    };
    game.mount.dataset.bench = JSON.stringify(result);
  }
}

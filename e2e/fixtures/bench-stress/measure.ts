import type { Scene } from '@blacklight/core';
import type { WebGLRenderer } from 'pixi.js';

/** What one stress test reports (`window.blacklightStress`). Times are medians, in ms. */
export interface StressResult {
  /** Time of `create()`. */
  createMs: number;
  /** From the end of `create()` to the second frame: everything the first frame prepares. */
  firstFrameMs: number;
  /** One fixed step of the scene. */
  stepMs: number;
  /** Scene draw and Pixi render of one frame (main thread). */
  drawMs: number;
  /** The longest of those frames: what preparing a part of a map costs. */
  worstDrawMs: number;
  /** A fixed loop of JavaScript timed next to the bursts: how fast the CPU was. */
  calibrationMs: number;
  /** Kilobytes of garbage one step makes. */
  garbageKb: number;
  /** JS heap after a collection, in MB. */
  heapMb: number;
  /** Textures on the graphics card, in MB (4 bytes per pixel). */
  texturesMb: number;
  /** Numbers of one test only. */
  [extra: string]: number;
}

declare global {
  interface Window {
    blacklightStress?: StressResult;
    gc?: () => void;
  }
  interface Performance {
    memory?: { usedJSHeapSize: number };
  }
}

const BURSTS = 15;
const FRAMES = 12;
const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]!;

const values = Float64Array.from({ length: 4000 }, (_, i) => i);
function calibrate(): number {
  const start = performance.now();
  for (let pass = 0; pass < 20; pass++)
    for (let i = 0; i < values.length; i++) values[i] = Math.sin(values[i]! + pass) * 1.0001;
  return performance.now() - start;
}

/** Times `frames` runs of `work`, one of them. */
export function time(frames: number, work: () => void): number {
  const start = performance.now();
  for (let i = 0; i < frames; i++) work();
  return (performance.now() - start) / frames;
}

const heap = () => performance.memory?.usedJSHeapSize ?? 0;

/** Runs the scene in bursts of frames back to back and publishes the result. */
export async function measure(
  scene: Scene,
  createMs: number,
  extra: () => Record<string, number> = () => ({}),
): Promise<void> {
  const { game } = scene;
  const created = performance.now();
  // create() has to end before the scene is the game's current one.
  while ((game.scene as unknown) !== scene) await new Promise((r) => setTimeout(r, 10));
  for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
  const firstFrameMs = performance.now() - created;
  game.pause();
  const step = () => (scene as Scene<never>).step(game.time.dt);
  const draw = () => {
    (scene as Scene<never>).draw(1);
    game.app.render();
  };
  for (let i = 0; i < 120; i++) {
    step();
    draw();
  }
  const steps: number[] = [];
  const draws: number[] = [];
  const speed: number[] = [];
  let worst = 0;
  for (let i = 0; i < BURSTS; i++) {
    await new Promise(requestAnimationFrame);
    speed.push(calibrate());
    let s = 0;
    let d = 0;
    for (let f = 0; f < FRAMES; f++) {
      s += time(1, step);
      const one = time(1, draw);
      worst = Math.max(worst, one);
      d += one;
    }
    steps.push(s / FRAMES);
    draws.push(d / FRAMES);
  }
  window.gc?.();
  const before = heap();
  for (let i = 0; i < 10; i++) step();
  const garbageKb = (heap() - before) / 10 / 1024;
  const more = extra();
  window.gc?.();
  const pixels = (game.app.renderer as WebGLRenderer).texture.managedTextures.reduce(
    // Pixi keeps empty places for the textures it dropped.
    (sum, source) => sum + (source ? source.pixelWidth * source.pixelHeight : 0),
    0,
  );
  const result: StressResult = {
    createMs,
    firstFrameMs,
    stepMs: median(steps),
    drawMs: median(draws),
    worstDrawMs: worst,
    calibrationMs: median(speed),
    garbageKb,
    heapMb: heap() / 2 ** 20,
    texturesMb: (pixels * 4) / 2 ** 20,
    ...more,
  };
  for (const key of Object.keys(result)) result[key] = Math.round(result[key]! * 1000) / 1000;
  window.blacklightStress = result;
  game.resume();
}

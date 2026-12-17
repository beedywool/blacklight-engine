import { AssetStore, Scene, type Game } from '@blacklight/core';
import { Texture } from 'pixi.js';
import { headlessGame } from '../../net/src/testing';
import type { SkeletonFile } from '../src/format';

export const STEP = 1 / 60;

/** An arm of two bones on a body, with a hand that can hold things. */
export const ARM: SkeletonFile = {
  image: 'arm',
  parts: {
    body: { x: 0, y: 0, width: 20, height: 40 },
    arm: { x: 20, y: 0, width: 30, height: 10 },
    fist: { x: 50, y: 0, width: 10, height: 10 },
    open: { x: 60, y: 0, width: 12, height: 10 },
    glove: { x: 72, y: 0, width: 12, height: 12 },
  },
  bones: [
    { name: 'root' },
    { name: 'upper', parent: 'root', y: -20, length: 30 },
    { name: 'lower', parent: 'upper', x: 30, length: 30 },
    { name: 'hand', parent: 'lower', x: 30 },
  ],
  slots: [
    { name: 'body', bone: 'root', attachment: 'body' },
    { name: 'arm', bone: 'upper', attachment: 'arm' },
    { name: 'hand', bone: 'hand', attachment: 'fist' },
    { name: 'blade', bone: 'hand' },
  ],
  skins: {
    default: {
      body: { body: {} },
      arm: { arm: { x: 15 } },
      hand: { fist: {}, open: {} },
      blade: { cut: { type: 'box', vertices: [0, -5, 40, -5, 40, 5, 0, 5] } },
    },
    gloves: { hand: { fist: { part: 'glove' } } },
  },
  aims: [{ bone: 'lower', reach: true, bend: 'right' }],
  animations: {
    idle: { duration: 1000 },
    raise: {
      duration: 500,
      loop: false,
      bones: {
        upper: {
          rotate: [
            { at: 0, value: 0 },
            { at: 500, value: -90 },
          ],
        },
      },
      events: [
        { at: 0, name: 'start' },
        { at: 250, name: 'half' },
        { at: 500, name: 'top' },
      ],
    },
    cut: {
      duration: 300,
      loop: false,
      next: 'idle',
      slots: {
        hand: { attachment: [{ at: 0, name: 'open' }] },
        blade: {
          attachment: [
            { at: 100, name: 'cut' },
            { at: 200, name: null },
          ],
        },
      },
      order: [{ at: 100, slots: ['hand', 'body'] }],
    },
    walk: {
      duration: 400,
      bones: {
        root: {
          move: [
            { at: 0, y: 0 },
            { at: 200, y: -8 },
            { at: 400, y: 0 },
          ],
        },
      },
      events: [{ at: 200, name: 'step' }],
    },
  },
};

export function testGame(): Game {
  const game = headlessGame({ width: 640, height: 360 });
  const assets = new AssetStore({ files: { 'assets/arm.png': '/arm.png' } } as never);
  assets.texture = () => Texture.WHITE;
  assets.find = (() => ['assets/arm.png']) as never;
  Object.assign(game, { assets });
  return game;
}

/** A scene to step by hand. */
export class TestScene extends Scene {
  tick(n = 1): void {
    for (let i = 0; i < n; i++) this.step(STEP);
  }
}

export async function testScene(game = testGame()): Promise<TestScene> {
  const scene = new TestScene();
  scene.init(game, 'test');
  await scene.start(undefined as never);
  return scene;
}

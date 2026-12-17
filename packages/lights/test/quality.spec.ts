import { describe, expect, it } from 'vitest';
import { detectLightQuality, lowerQuality, pickLights } from '../src/quality';

const device = { webgl: 2, gpu: '', maxTextureSize: 16384, mobile: false };

describe('detectLightQuality', () => {
  it.each([
    ['NVIDIA GeForce RTX 3060/PCIe/SSE2', false, 'high'],
    ['ANGLE (Intel, Mesa Intel(R) Iris(R) Xe Graphics (RPL-U), OpenGL 4.6)', false, 'high'],
    ['Adreno (TM) 740', true, 'medium'],
    ['Apple GPU', true, 'medium'],
    ['Mali-G78', true, 'medium'],
    ['Adreno (TM) 506', true, 'low'],
    ['Mali-T830', true, 'low'],
    ['Mali-G51', true, 'low'],
    ['PowerVR Rogue GE8320', true, 'low'],
    [
      'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)',
      false,
      'low',
    ],
    ['llvmpipe (LLVM 15.0.7, 256 bits)', false, 'low'],
  ] as const)('%s', (gpu, mobile, level) => {
    expect(detectLightQuality({ ...device, gpu, mobile })).toBe(level);
  });

  it('falls back to a tint without WebGL 2', () => {
    expect(detectLightQuality({ ...device, webgl: 1 })).toBe('tint');
    expect(detectLightQuality({ ...device, webgl: 0 })).toBe('tint');
  });
});

describe('pickLights', () => {
  const view = { x: 0, y: 0, width: 100, height: 100 };
  const light = (x: number, y: number, more = {}) => ({
    x,
    y,
    radius: 20,
    strength: 1,
    priority: 0,
    ...more,
  });

  it('drops lights that do not reach the view or are off', () => {
    const inside = light(50, 50);
    const edge = light(-19, 50);
    const lights = [inside, edge, light(-21, 50), light(-18, -18), light(50, 50, { strength: 0 })];
    expect(pickLights(lights, view, 10)).toEqual([inside, edge]);
  });

  it('keeps priority first, then what lights the view most', () => {
    const near = light(50, 50);
    const far = light(5, 5);
    const bright = light(5, 95, { strength: 8 });
    const boss = light(99, 99, { priority: 1, strength: 0.1 });
    expect(pickLights([far, near, bright, boss], view, 3)).toEqual([boss, bright, near]);
    expect(pickLights([far, near], view, 0)).toEqual([]);
  });
});

describe('lowerQuality', () => {
  it('goes down with game.quality, to low at most', () => {
    expect([0, 1, 2, 3].map((steps) => lowerQuality('high', steps))).toEqual([
      'high',
      'medium',
      'low',
      'low',
    ]);
    expect(lowerQuality('low', 2)).toBe('low');
    expect(lowerQuality('tint', 2)).toBe('tint');
  });
});

// PE-01, PE-03: what the particle editor reads and writes, its effects to start from, their cost.
import { describe, expect, it } from 'vitest';
import { Random } from '../../../core/src/random';
import { birth, lookAt } from '../../../core/src/objects/particle-math';
import { PRESETS, checkEffect, costOf, newEffectText, parseEffect } from '../../src/core/particles';

describe('particle effects', () => {
  it('reads an effect, and an empty file', () => {
    expect(parseEffect('')).toEqual({});
    expect(parseEffect('{"rate": 5}')).toEqual({ rate: 5 });
  });

  it('refuses what the schema refuses, and names it', () => {
    for (const bad of [
      { rates: 5 },
      { rate: -1 },
      { lifetime: [0, 10] },
      { shape: 'cube' },
      { scaleCurve: [{ at: 2, value: 1 }] },
      { colors: [{ at: 0, color: 'red' }] },
      [],
    ])
      expect(() => checkEffect(bad)).toThrow();
    expect(() => checkEffect({ rate: -1 })).toThrow(/^rate /);
  });

  it('every effect to start from is valid, and cheap', () => {
    expect(Object.keys(PRESETS)).toEqual(['fire', 'smoke', 'rain', 'sparks', 'magic']);
    for (const [name, { effect }] of Object.entries(PRESETS)) {
      expect(parseEffect(newEffectText(name))).toEqual(effect);
      expect(costOf(effect).level).toBe('light');
    }
    expect(() => newEffectText('snow')).toThrow('fire, smoke, rain, sparks, magic');
  });

  it('says what an effect costs', () => {
    expect(costOf({})).toMatchObject({ alive: 16, level: 'light' });
    expect(costOf({ rate: 300, lifetime: 2000 })).toMatchObject({ alive: 500, level: 'medium' });
    expect(costOf({ rate: 1000, lifetime: 2000, max: 4000 }).level).toBe('heavy');
    expect(costOf({ rate: 60, lifetime: 1000, scale: [20, 20] }).level).toBe('heavy');
    expect(costOf({ rate: 50, emitting: false, burst: 10 }).alive).toBe(10);
  });
});

describe('what a particle does', () => {
  it('is born in its area, and goes where it is sent', () => {
    const random = new Random(1);
    for (let i = 0; i < 50; i++) {
      const p = birth({ area: 20, angle: 90, speed: 100 }, random);
      expect(Math.hypot(p.x, p.y)).toBeLessThanOrEqual(20);
      expect([p.vx, p.vy].map((v) => Math.round(v) + 0)).toEqual([0, 100]);
    }
  });

  it('follows its curves, which win over the simple settings', () => {
    const curve = [
      { at: 0, value: 0 },
      { at: 0.5, value: 2 },
      { at: 1, value: 1 },
    ];
    const at = (t: number) => lookAt({ scale: [9, 9], scaleCurve: curve }, t).scale;
    expect([0, 0.25, 0.5, 0.75, 1].map(at)).toEqual([0, 1, 2, 1.5, 1]);
    const colors = [
      { at: 0, color: '#000000' },
      { at: 1, color: 0xff8000 },
    ];
    expect(lookAt({ tint: 0xffffff, colors }, 0.5).tint).toBe(0x804000);
    expect(lookAt({}, 0.5)).toEqual({ scale: 1, alpha: 0.5, tint: undefined });
    expect(lookAt({ tint: [0, 0x0000fe] }, 0.5).tint).toBe(0x7f);
  });
});

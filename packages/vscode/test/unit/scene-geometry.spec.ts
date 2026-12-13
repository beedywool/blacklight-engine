import { describe, expect, it } from 'vitest';
import {
  angleTo,
  corners,
  fitView,
  gridStep,
  hits,
  localToWorld,
  scaleFromHandle,
  scaleValue,
  snap,
  toScreen,
  toWorld,
  worldToLocal,
  zoomAt,
} from '../../webview/scene-geometry';

const box = { x: -10, y: -20, width: 20, height: 40 };

describe('scene editor geometry', () => {
  it('converts between screen and world, and zooms around the pointer', () => {
    const view = { x: 100, y: 50, zoom: 2 };
    expect(toScreen(view, { x: 110, y: 60 })).toEqual({ x: 20, y: 20 });
    expect(toWorld(view, { x: 20, y: 20 })).toEqual({ x: 110, y: 60 });
    const zoomed = zoomAt(view, { x: 20, y: 20 }, 2);
    expect(zoomed.zoom).toBe(4);
    expect(toWorld(zoomed, { x: 20, y: 20 })).toEqual({ x: 110, y: 60 });
  });

  it('fits a rectangle in the canvas', () => {
    const view = fitView({ x: 0, y: 0, width: 3840, height: 2160 }, 448, 300, 24);
    expect(view.zoom).toBeCloseTo(0.1);
    const center = toScreen(view, { x: 1920, y: 1080 });
    expect(center.x).toBeCloseTo(224);
    expect(center.y).toBeCloseTo(150);
  });

  it('places, hits and inverts rotated and scaled objects', () => {
    const p = { type: 'Hero', x: 100, y: 100, angle: 90, scale: 2 };
    const top = localToWorld(p, { x: 0, y: -20 });
    expect(top.x).toBeCloseTo(140);
    expect(top.y).toBeCloseTo(100);
    const back = worldToLocal(p, top);
    expect(back.x).toBeCloseTo(0);
    expect(back.y).toBeCloseTo(-20);
    expect(hits(p, box, { x: 135, y: 100 })).toBe(true);
    // Unrotated, (100, 135) would be inside; rotated 90°, the box lies along x.
    expect(hits(p, box, { x: 100, y: 135 })).toBe(false);
    expect(corners({ type: 'A', x: 0, y: 0 }, box)[2]).toEqual({ x: 10, y: 20 });
  });

  it('scales from handles around the origin, corners keeping proportions', () => {
    const p = { type: 'Hero', x: 0, y: 0, scale: { x: 1, y: 2 } };
    expect(scaleFromHandle(p, box, 'e', { x: 30, y: 0 })).toEqual({ x: 3, y: 2 });
    expect(scaleFromHandle(p, box, 'n', { x: 0, y: -20 })).toEqual({ x: 1, y: 1 });
    const corner = scaleFromHandle(p, box, 'se', { x: 20, y: 80 });
    expect(corner.x).toBeCloseTo(2);
    expect(corner.y).toBeCloseTo(4);
    expect(scaleValue(2, 2)).toBe(2);
    expect(scaleValue(1, 2)).toEqual({ x: 1, y: 2 });
  });

  it('rotates toward the pointer, in steps with Shift', () => {
    const p = { type: 'Hero', x: 0, y: 0 };
    expect(angleTo(p, { x: 0, y: -10 })).toBe(0);
    expect(angleTo(p, { x: 10, y: 0 })).toBe(90);
    expect(angleTo(p, { x: 10, y: -9 }, 15)).toBe(45);
    expect(angleTo(p, { x: -10, y: 0 })).toBe(-90);
  });

  it('snaps and spaces grid lines', () => {
    expect(snap(13, 8)).toBe(16);
    expect(snap(13.456, 1)).toBe(13.46);
    expect(gridStep(8, 0.1, 8)).toBe(128);
    expect(gridStep(8, 2, 8)).toBe(8);
  });
});

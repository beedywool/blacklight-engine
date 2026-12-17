import { afterEach, describe, expect, it } from 'vitest';
import { applyColorMatrix, colorFilterMatrix, colorSimulationMatrix } from '../../src/color-filter';
import { CONFIG, Empty, scenes, startGame } from './helpers';

const KEY = `blacklight:${CONFIG.id}:settings`;
afterEach(() => localStorage.removeItem(KEY));

/** The color `fill` becomes through a CSS filter, drawn by the browser itself. */
function filtered(filter: string, fill: string): number[] {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 4;
  const context = canvas.getContext('2d')!;
  context.filter = filter;
  context.fillStyle = fill;
  context.fillRect(0, 0, 4, 4);
  return [...context.getImageData(1, 1, 1, 1).data.slice(0, 3)];
}

describe('color filter in a browser (CB-01)', () => {
  it('applies to the whole game, saves filter and strength, and restores them at the next start', async () => {
    const options = { scenes: scenes({ main: Empty }) };
    const game = await startGame(options);
    expect(game.mount.style.filter).toBe('');
    const changes: unknown[] = [];
    game.colorFilter.events.on('change', (change) => changes.push(change));
    game.colorFilter.set('deuteranopia', 0.5);
    game.colorFilter.set('deuteranopia', 0.5);
    expect(changes).toEqual([{ filter: 'deuteranopia', strength: 0.5 }]);
    const applied = game.mount.style.filter;
    expect(applied).toContain('bl-color-filter-deuteranopia-500');
    const m = colorFilterMatrix('deuteranopia', 0.5);
    const [r, g, b] = filtered(applied.replaceAll('"', ''), 'rgb(200, 80, 40)');
    expect(Math.abs(r! - (m[0] * 200 + m[1] * 80 + m[2] * 40))).toBeLessThan(2);
    expect(Math.abs(g! - (m[3] * 200 + m[4] * 80 + m[5] * 40))).toBeLessThan(2);
    expect(Math.abs(b! - (m[6] * 200 + m[7] * 80 + m[8] * 40))).toBeLessThan(2);

    const next = await startGame(options);
    expect(next.colorFilter.filter).toBe('deuteranopia');
    expect(next.colorFilter.strength).toBe(0.5);
    expect(next.mount.style.filter).toBe(applied);
    next.colorFilter.set('none');
    expect(next.mount.style.filter).toBe('');
    expect(() => next.colorFilter.set('sepia' as 'none')).toThrow(/Unknown color filter "sepia"/);
  });

  it('simulates a deficiency in linear light', () => {
    const element = document.createElement('div');
    document.body.append(element);
    applyColorMatrix(element, colorSimulationMatrix('deuteranopia'), { linear: true });
    const url = element.style.filter.replaceAll('"', '');
    const red = filtered(url, 'rgb(230, 0, 18)');
    // Pure red turns to a dark yellow: red and green channels come close.
    expect(red[0]! - red[1]!).toBeLessThan(40);
    expect(filtered(url, 'rgb(128, 128, 128)').every((v) => Math.abs(v - 128) < 3)).toBe(true);
    applyColorMatrix(element, null);
    expect(element.style.filter).toBe('');
    element.remove();
  });
});

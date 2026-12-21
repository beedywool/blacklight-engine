import { describe, expect, it } from 'vitest';
import { createGame } from '../../src/game';
import type { GameHost } from '../../src/host';
import { CONFIG, Empty, frames, scenes } from './helpers';

describe('GameHost', () => {
  it('runs a game without a page element: size, title and state go through the host', async () => {
    const calls: string[] = [];
    const host: GameHost = {
      devicePixelRatio: 1,
      size: () => ({ width: 640, height: 360 }),
      setTitle: (title) => calls.push(`title ${title}`),
      setState: (key, value) => calls.push(`${key} ${value}`),
    };
    const game = await createGame(CONFIG, { scenes: scenes({ main: Empty }), host });
    try {
      await frames(2);
      expect(game.scene?.name).toBe('main');
      expect(game.viewport.scale).toBe(2);
      expect(game.app.stage.children.at(-1)).toBe(game.uiLayer);
      expect(calls).toEqual([
        `title ${CONFIG.name}`,
        'state loading',
        'scene main',
        'state running',
      ]);
      expect(game.host.element).toBeUndefined();
      expect(() => game.mount).toThrow(/has none/);
    } finally {
      await game.destroy();
    }
  });

  it('needs a mount or a host', async () => {
    await expect(createGame(CONFIG, { scenes: scenes({ main: Empty }) })).rejects.toThrow(
      /`mount`.*or `host`/,
    );
  });
});

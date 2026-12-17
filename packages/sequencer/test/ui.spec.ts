// @vitest-environment happy-dom
// Dialogue of sequences in the UI package: what the window is given, without drawing it.
import type { Scene } from '@blacklight/core';
import type { Dialogue } from '@blacklight/ui';
import { describe, expect, it, vi } from 'vitest';
import { createSequenceDialogue } from '../src/ui';

// A game with one translation: a text without one is its own fallback.
vi.mock('@blacklight/ui', async (original) => ({
  ...(await original<object>()),
  t: (key: string, _values: object, fallback: string) =>
    key === 'hello' ? 'Hello, captain.' : fallback,
}));

describe('sequence dialogue', () => {
  it('shows translated lines in one window, read by the player', () => {
    const opened: { dialogue: Dialogue }[] = [];
    let closed = 0;
    const scene = {
      ui: {
        open: (_component: unknown, props: { dialogue: Dialogue }) => {
          opened.push(props);
          return { close: () => closed++ };
        },
      },
    } as unknown as Scene<never>;
    const dialogue = createSequenceDialogue();

    const first = dialogue.show({ text: 'hello', speaker: 'mira', portrait: 'mira happy' }, scene);
    const { view } = opened[0]!.dialogue;
    expect(view.line).toMatchObject({ text: 'Hello, captain.', speaker: 'mira' });
    expect(view.portraits).toMatchObject([{ character: 'mira', expression: 'happy' }]);
    expect(first.read).toBe(false);
    opened[0]!.dialogue.next();
    expect(first.read).toBe(true);

    // The next line takes the window: closing the first does not blink.
    const second = dialogue.show({ text: 'Not a key.' }, scene);
    first.close();
    expect([opened.length, closed, view.line?.text]).toEqual([1, 0, 'Not a key.']);
    second.close();
    expect(closed).toBe(1);
  });
});

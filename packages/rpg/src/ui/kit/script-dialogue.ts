import { Dialogue } from '@blacklight/ui';

/** An Ink story that says nothing: lines come from scripts. */
const EMPTY = { inkVersion: 21, root: [['done', { '#n': 'g-0' }], 'done', {}], listDefs: {} };

/** What a line needs from a script. */
interface ScriptLine {
  text: string;
  speaker?: string;
  portrait?: string;
}

/**
 * The lines and choices of scripts, for a `DialogueBox`: each one waits for the player. The last
 * line stays until the next one replaces it, so the window does not blink between two lines.
 */
export class ScriptDialogue extends Dialogue {
  private answer: ((index: number) => void) | undefined;
  private lines = 0;
  /** Frames since the last line was answered. */
  idle = 0;
  /** Choice given by the `back` action. */
  cancelIndex: number | undefined;

  constructor() {
    super(EMPTY);
  }

  /** `true` while a line or choices wait for the player. */
  get waiting(): boolean {
    return this.answer !== undefined;
  }

  /** Shows a line until the player moves on. */
  say({ text, speaker, portrait }: ScriptLine): Promise<void> {
    const [character, expression = 'neutral'] = portrait?.split(/\s+/) ?? [];
    this.view.portraits = character ? [{ character, expression, position: 'left' }] : [];
    this.view.choices = [];
    this.view.line = {
      text,
      tags: [],
      id: `script-${this.lines++}`,
      ...(speaker && { speaker }),
    };
    return new Promise((resolve) => (this.answer = () => resolve()));
  }

  /** Offers choices, under the last line when it is still there. */
  ask(texts: readonly string[], cancel: number | undefined): Promise<number> {
    this.cancelIndex = cancel;
    this.view.choices = texts.map((text, index) => ({ index, text, tags: [] }));
    return new Promise((resolve) => (this.answer = resolve));
  }

  private settle(index: number): void {
    const { answer } = this;
    this.answer = undefined;
    this.idle = 0;
    answer?.(index);
  }

  override next(): boolean {
    if (this.view.choices.length > 0 || !this.answer) return false;
    this.settle(0);
    return true;
  }

  override choose(index: number): void {
    this.view.choices = [];
    this.settle(index);
  }

  /** Takes the window away. */
  clear(): void {
    this.view.line = null;
    this.view.choices = [];
    this.view.portraits = [];
    this.cancelIndex = undefined;
    this.settle(0);
  }
}

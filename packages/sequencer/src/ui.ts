// `@blacklight/sequencer/ui`: dialogue tracks shown with the dialogue box of `@blacklight/ui`.
import type { Scene } from '@blacklight/core';
import { Dialogue, DialogueBox, t, type ScreenHandle } from '@blacklight/ui';
import { defineComponent, h, markRaw, type PropType } from 'vue';
import type { SequenceDialogue, SequenceLine, SequenceLineHandle } from './player';

/** An Ink story that says nothing: the lines come from the sequence. */
const EMPTY = { inkVersion: 21, root: [['done', { '#n': 'g-0' }], 'done', {}], listDefs: {} };

/** A {@link Dialogue} whose lines are those of sequences. */
class SequenceLines extends Dialogue {
  private count = 0;
  private current: { read: boolean } | undefined;

  constructor() {
    super(EMPTY);
  }

  say({ text, speaker, portrait }: SequenceLine): { read: boolean } {
    const [character, expression = 'neutral'] = portrait?.split(/\s+/) ?? [];
    this.view.portraits = character ? [{ character, expression, position: 'left' }] : [];
    this.view.line = {
      // A key is translated; a text with no translation is shown as it is.
      text: t(text, {}, text),
      tags: [],
      id: `sequence-${this.count++}`,
      ...(speaker && { speaker }),
    };
    return (this.current = { read: false });
  }

  override next(): boolean {
    if (!this.current || this.current.read) return false;
    this.current.read = true;
    return true;
  }

  isCurrent(line: object): boolean {
    return this.current === line;
  }
}

/** Names and colors of speakers, as `DialogueBox` takes them. */
export type SequenceSpeakers = Record<
  string,
  | string
  | {
      /** Name shown over the line. */
      name: string;
      /** CSS color of the name. */
      color?: string;
    }
>;

const SequenceScreen = defineComponent({
  name: 'SequenceScreen',
  props: {
    dialogue: { type: Object as PropType<SequenceLines>, required: true },
    speakers: { type: Object as PropType<SequenceSpeakers>, default: undefined },
    portrait: {
      type: Function as PropType<(character: string, expression: string) => string | undefined>,
      default: undefined,
    },
  },
  setup(props) {
    return () =>
      h(DialogueBox, {
        dialogue: props.dialogue,
        speakers: props.speakers,
        portrait: props.portrait,
        quickMenu: false,
      });
  },
});

/**
 * Makes what shows the dialogue of sequences, with the names and colors of your speakers. Without
 * options, use {@link sequenceDialogue}.
 *
 * @example
 * ```ts
 * import { setupSequencer } from '@blacklight/sequencer';
 * import { createSequenceDialogue } from '@blacklight/sequencer/ui';
 *
 * setupSequencer({
 *   dialogue: createSequenceDialogue({ speakers: { mira: { name: 'Mira', color: '#f6c177' } } }),
 * });
 * ```
 */
export function createSequenceDialogue(
  options: {
    /** Names and colors by speaker id. @defaultValue `t('speakers.<id>')`, else the id */
    speakers?: SequenceSpeakers;
    /** Image URL of a portrait. @defaultValue the image asset `<character>-<expression>` */
    portrait?: (character: string, expression: string) => string | undefined;
  } = {},
): SequenceDialogue {
  const windows = new WeakMap<Scene<never>, { lines: SequenceLines; screen: ScreenHandle }>();
  return {
    show(line, scene): SequenceLineHandle {
      let open = windows.get(scene);
      if (!open) {
        const lines = markRaw(new SequenceLines());
        const screen = scene.ui.open(
          SequenceScreen,
          { dialogue: lines, speakers: options.speakers, portrait: options.portrait },
          // The press that reads a line must not reach the hero too.
          { enter: 'none', leave: 'fade', blockInput: true, closeOnBack: false },
        ) as ScreenHandle;
        open = { lines, screen };
        windows.set(scene, open);
      }
      const { lines, screen } = open;
      const shown = lines.say(line);
      return {
        get read() {
          return shown.read;
        },
        close() {
          // Another line took the window meanwhile: it is not this one's to close.
          if (!lines.isCurrent(shown)) return;
          windows.delete(scene);
          screen.close();
        },
      };
    },
  };
}

/**
 * Shows the dialogue of sequences in the `DialogueBox` of `@blacklight/ui`: text with its typing
 * effect, speaker, portrait, translation keys. A game made with the CLI that uses both packages
 * has it without any setup.
 *
 * @example
 * ```ts
 * import { playSequence } from '@blacklight/sequencer';
 * import { sequenceDialogue } from '@blacklight/sequencer/ui';
 *
 * playSequence(this, intro, { dialogue: sequenceDialogue });
 * ```
 */
export const sequenceDialogue: SequenceDialogue = createSequenceDialogue();

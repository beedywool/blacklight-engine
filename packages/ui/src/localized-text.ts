import { watch } from 'vue';
import { Text, type TextOptions } from '@blacklight/core';
import { useI18n, type I18n, type MessageValues } from './i18n';

/**
 * Scripts with letters or marks above or below Latin ones (Arabic, Indic scripts, Thai, Khmer…).
 * Pixi sizes a text's texture from Latin letters, which cuts them.
 */
const TALL_SCRIPT = /[\u0590-\u10ff\u1200-\u1cff\ufb1d-\ufdff\ufe70-\ufeff]/;

/**
 * A core `Text` that shows a translation: a sign, a name over a door, a score drawn in the world.
 * Give it a `key` (and `values`) instead of `text`; it changes with the language, also while the
 * game is paused. Everything else (`style`, `bitmap`, `anchor`, behaviors) works as on `Text`.
 *
 * Snapshots save the key and the values, not the translated text, so two players in different
 * languages keep the same state online. A subclass that overrides `create()` or `onRestore()`
 * calls `super`, which is where the text starts following the language.
 *
 * @example
 * ```ts
 * import { LocalizedText } from '@blacklight/ui';
 *
 * // Inside a scene, with "sign": { "coins": { "one": "{count} coin", "other": "{count} coins" } }
 * const sign = this.spawn(LocalizedText, {
 *   key: 'sign.coins',
 *   values: { count: 3 },
 *   style: { fontFamily: 'title', fontSize: 32, fill: 0xffffff },
 * });
 * sign.values = { count: 4 }; // '4 coins', '4 枚'…
 * ```
 */
export class LocalizedText extends Text {
  private messageKey = '';
  private messageValues: MessageValues = {};
  /** Padding added for a tall script, to tell it from one the game's style sets. */
  private scriptPadding = 0;

  constructor(options: TextOptions = {}) {
    super(options);
    // Saved by snapshotState(), not as fields of the game's subclass.
    this.markEngineKeys();
  }

  /** Translation key shown (`sign.inn`); an empty key leaves `text` alone. */
  get key(): string {
    return this.messageKey;
  }
  set key(value: string) {
    this.messageKey = value;
    this.translate();
  }

  /** Values of the message's `{name}` placeholders; `count` picks the plural form. Assign an object to change them. */
  get values(): Readonly<MessageValues> {
    return this.messageValues;
  }
  set values(value: MessageValues) {
    this.messageValues = { ...value };
    this.translate();
  }

  override create(): void {
    this.followLanguage();
  }

  override onRestore(): void {
    this.followLanguage();
  }

  /** Saves the key and its values; the text itself only when there is no key. */
  override snapshotState(): {
    /** The text shown, empty when a key gives it. */
    text: string;
    /** Translation key. */
    key: string;
    /** Values of the placeholders. */
    values: MessageValues;
  } {
    return {
      text: this.messageKey ? '' : this.text,
      key: this.messageKey,
      values: { ...this.messageValues },
    };
  }

  /** Restores the key and its values, shown in the current language. */
  override restoreState(state: Record<string, unknown>): void {
    super.restoreState(state);
    if (typeof state.key !== 'string') return;
    this.messageKey = state.key;
    this.messageValues = { ...(state.values as MessageValues | undefined) };
    this.translate();
  }

  private followLanguage(): void {
    this.translate();
    // Synchronous: the text is right in the frame that follows the switch, paused or not.
    this.disposables.add(watch(this.i18n.version, () => this.translate(), { flush: 'sync' }));
  }

  private get i18n(): I18n {
    // Spawn properties are set before the object joins its game: the running game's until then.
    return (this.game?.ui as { i18n?: I18n } | undefined)?.i18n ?? useI18n();
  }

  private translate(): void {
    if (!this.messageKey) return;
    this.text = this.i18n.t(this.messageKey, this.messageValues);
    const { style } = this.view;
    if (style.padding !== this.scriptPadding) {
      if (style.padding !== 0) return; // The game chose its own.
      this.scriptPadding = 0; // A new style was assigned.
    }
    // Padding enlarges the texture and leaves the text where it is.
    const padding = TALL_SCRIPT.test(this.text) ? Math.ceil(style.fontSize / 2) : 0;
    if (padding === this.scriptPadding) return;
    this.scriptPadding = padding;
    style.padding = padding;
  }
}

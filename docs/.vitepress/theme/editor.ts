// CodeMirror 6 on the BlackLight roles (theme/style.css): the card surface, its container steps for
// gutters, selection and tooltips, and a syntax palette with one hue per kind of token (violet keywords, green strings, amber numbers,
// blue calls, gold types, rose properties, muted italic comments) so code reads faster than the
// white-on-grey it used to be. Loaded only in the browser (live examples import it on mount).
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorState, StateEffect, StateField, type Extension, type Text } from '@codemirror/state';
import { Decoration, EditorView, keymap, type DecorationSet } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { tags } from '@lezer/highlight';
import { basicSetup } from 'codemirror';
import { syntaxColors } from './syntax';

const theme = EditorView.theme(
  {
    '&': {
      color: 'var(--on-surface)',
      backgroundColor: 'var(--sc)',
      height: '100%',
      fontSize: '13px',
    },
    '.cm-scroller': {
      fontFamily: 'var(--vp-font-family-mono)',
      lineHeight: '1.65',
    },
    '.cm-content': { caretColor: 'var(--primary)' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--primary)' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
      { backgroundColor: 'var(--secc)' },
    '.cm-gutters': {
      backgroundColor: 'var(--sc)',
      color: 'var(--outline)',
      border: 'none',
    },
    '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--sch) 60%, transparent)' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--on-surface)' },
    // Lines a solution changed, after the solution button applied it.
    '.cm-highlight-line': {
      backgroundColor: 'var(--sch)',
      boxShadow: 'inset 3px 0 0 var(--primary)',
    },
    '.cm-matchingBracket': { backgroundColor: 'var(--schh)', outline: '1px solid var(--outline)' },
    '.cm-tooltip': {
      backgroundColor: 'var(--schh)',
      color: 'var(--on-surface)',
      border: 'none',
      borderRadius: '6px',
    },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      backgroundColor: 'var(--secc)',
      color: 'var(--on-secc)',
    },
    '.cm-panels': { backgroundColor: 'var(--sch)', color: 'var(--on-surface)' },
    '.cm-foldPlaceholder': {
      backgroundColor: 'var(--schh)',
      border: 'none',
      color: 'var(--on-sv)',
    },
  },
  { dark: true },
);

const highlight = HighlightStyle.define([
  {
    tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword, tags.definitionKeyword],
    color: syntaxColors.keyword,
    fontWeight: '600',
  },
  {
    tag: [tags.string, tags.special(tags.string), tags.attributeValue],
    color: syntaxColors.string,
  },
  { tag: tags.regexp, color: syntaxColors.regexp },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
    color: syntaxColors.comment,
    fontStyle: 'italic',
  },
  { tag: tags.number, color: syntaxColors.number },
  { tag: [tags.bool, tags.null, tags.atom], color: syntaxColors.constant },
  { tag: [tags.typeName, tags.className, tags.namespace], color: syntaxColors.type },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    color: syntaxColors.call,
  },
  { tag: [tags.propertyName, tags.definition(tags.propertyName)], color: syntaxColors.property },
  { tag: tags.tagName, color: syntaxColors.tag },
  { tag: tags.attributeName, color: syntaxColors.attribute },
  { tag: [tags.operator, tags.operatorKeyword], color: syntaxColors.operator },
  { tag: [tags.punctuation, tags.bracket, tags.separator], color: syntaxColors.punctuation },
  { tag: [tags.meta, tags.processingInstruction], color: syntaxColors.meta },
  { tag: tags.invalid, color: syntaxColors.invalid, textDecoration: 'underline wavy' },
]);

/** Replaces the highlighted lines (1-based) of an editor. */
const setHighlightedLines = StateEffect.define<number[]>();

function lineDecorations(lines: number[], doc: Text): DecorationSet {
  const marks = lines
    .filter((line) => line >= 1 && line <= doc.lines)
    .map((line) => Decoration.line({ class: 'cm-highlight-line' }).range(doc.line(line).from));
  return Decoration.set(marks, true);
}

const highlightedLines = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, transaction) {
    for (const effect of transaction.effects)
      if (effect.is(setHighlightedLines))
        return lineDecorations(effect.value, transaction.state.doc);
    return marks.map(transaction.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** Marks lines of the editor, such as the ones a solution changed. */
export function setHighlight(view: EditorView, lines: number[]): void {
  view.dispatch({ effects: setHighlightedLines.of(lines) });
}

/** Editor extensions for a file, picked by its extension. */
function language(path: string): Extension {
  if (path.endsWith('.json')) return json();
  return javascript({ typescript: true });
}

/**
 * Creates an editor in `parent` for `path`. `onChange` gets the whole text after each edit.
 */
export function createEditor(
  parent: HTMLElement,
  path: string,
  text: string,
  onChange: (text: string) => void,
): EditorView {
  return new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      extensions: [
        basicSetup,
        keymap.of([indentWithTab]),
        language(path),
        theme,
        syntaxHighlighting(highlight),
        highlightedLines,
        EditorView.contentAttributes.of({ 'aria-label': `Code of ${path}` }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onChange(update.state.doc.toString());
        }),
      ],
    }),
  });
}

/** Replaces the whole text of an editor. */
export function setText(view: EditorView, text: string): void {
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
}

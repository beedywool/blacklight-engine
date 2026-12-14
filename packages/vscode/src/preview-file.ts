// The text of a `<Component>.preview.ts`: one variant with sample values for the component's props
// (required ones set, optional ones commented out), so a new component previews at once; and the
// edit that adds the props a variant lacks.
import type * as TS from 'typescript';
import { propertyKey, type SampleProp } from './core/preview-data';

/** A prop the component declares (`PreviewProp` of `@blacklight/ui/preview`). */
export interface DeclaredProp {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'array' | 'object' | 'function' | 'any';
  required: boolean;
}

const VALUES: Record<DeclaredProp['type'], (name: string) => string> = {
  string: (name) => `'${name}'`,
  number: () => '1',
  boolean: () => 'false',
  array: () => '[]',
  object: () => '{}',
  function: () => '() => {}',
  any: () => 'undefined',
};

/**
 * The props to write: the samples read from the component's types, in their order, then the
 * props the running component declares that the source did not show (a value of their runtime
 * type). The running component says which props are required when it knows.
 */
export function mergeProps(
  samples: readonly SampleProp[] | undefined,
  declared: readonly DeclaredProp[],
): SampleProp[] {
  const runtime = new Map(declared.map((p) => [p.name, p]));
  const out = (samples ?? []).map((s) => {
    const known = runtime.get(s.name);
    return known ? { ...s, required: known.required } : s;
  });
  const names = new Set(out.map((s) => s.name));
  for (const p of declared)
    if (!names.has(p.name))
      out.push({ name: p.name, required: p.required, value: VALUES[p.type](p.name) });
  return out;
}

/** The lines of one prop in an object literal, commented out when it is optional. */
function propLines(prop: SampleProp, by: string, commented: boolean): string[] {
  const text = `${propertyKey(prop.name)}: ${prop.value},${prop.note ? ` // ${prop.note}` : ''}`;
  return text.split('\n').map((line) => `${by}${commented ? '// ' : ''}${line}`);
}

/**
 * A preview file for `screen` (the component's name) with `props`: each required prop with its
 * sample value, each optional one commented out, and a commented `$slots` line.
 */
export function previewFileText(
  screen: string,
  props: readonly (SampleProp | DeclaredProp)[],
): string {
  const samples = props.map((p) =>
    'value' in p ? p : { name: p.name, required: p.required, value: VALUES[p.type](p.name) },
  );
  return [
    `// Props of ${screen} in the component preview. Each export is a variant: an object of props,`,
    '// picked in the preview panel. `$slots` gives its slots (a text, or a function returning nodes).',
    '// The values are samples made from the prop types: change them to what the game shows.',
    '// Only the dev preview reads this file.',
    'export default {',
    ...samples.flatMap((p) => propLines(p, '    ', !p.required)),
    "    // $slots: { default: 'Text' },",
    '};',
    '',
  ].join('\n');
}

/**
 * Adds `props` to the variant `variant` of a preview file (`default` is `export default`), before
 * the object's closing brace, indented like its other props. Returns the new text, or `undefined`
 * when the variant is not an object literal of the file.
 */
export function addPropsToVariant(
  ts: typeof TS,
  source: string,
  variant: string,
  props: readonly SampleProp[],
): string | undefined {
  if (props.length === 0) return source;
  const file = ts.createSourceFile('x.preview.ts', source, ts.ScriptTarget.Latest, true);
  let target: TS.Expression | undefined;
  for (const s of file.statements) {
    if (variant === 'default' && ts.isExportAssignment(s) && !s.isExportEquals)
      target = s.expression;
    if (
      variant !== 'default' &&
      ts.isVariableStatement(s) &&
      s.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    )
      for (const d of s.declarationList.declarations)
        if (ts.isIdentifier(d.name) && d.name.text === variant) target = d.initializer;
  }
  while (
    target &&
    (ts.isSatisfiesExpression(target) ||
      ts.isAsExpression(target) ||
      ts.isParenthesizedExpression(target))
  )
    target = target.expression;
  if (!target || !ts.isObjectLiteralExpression(target)) return undefined;

  const lineStart = (at: number) => source.lastIndexOf('\n', at - 1) + 1;
  const first = target.properties[0];
  const close = target.getEnd() - 1;
  const closeIndent = /^[ \t]*/.exec(source.slice(lineStart(close)))![0];
  const multiline = source.slice(target.getStart(), close).includes('\n');
  const by =
    first && multiline
      ? /^[ \t]*/.exec(source.slice(lineStart(first.getStart())))![0]
      : `${closeIndent}    `;
  const lines = props.flatMap((p) => propLines(p, by, false));
  if (!multiline) {
    // `{ a: 1 }` becomes a block: its props on their own lines.
    const own = target.properties.map((p) => `${by}${p.getText()},`);
    return (
      source.slice(0, target.getStart()) +
      ['{', ...own, ...lines, `${closeIndent}}`].join('\n') +
      source.slice(target.getEnd())
    );
  }
  const last = target.properties.at(-1);
  const needsComma = last && !/^\s*,/.test(source.slice(last.getEnd(), close));
  // Before the line of the closing brace, or before the brace when something precedes it there.
  const alone = source.slice(lineStart(close), close).trim() === '';
  const insertAt = alone ? lineStart(close) : close;
  const insert = alone ? `${lines.join('\n')}\n` : `\n${lines.join('\n')}\n${closeIndent}`;
  let text = source.slice(0, insertAt) + insert + source.slice(insertAt);
  if (needsComma) text = text.slice(0, last.getEnd()) + ',' + text.slice(last.getEnd());
  return text;
}

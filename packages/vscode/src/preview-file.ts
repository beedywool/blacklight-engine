// The text of a new `<Component>.preview.ts`: one variant with the component's props, required ones
// with a value to change and optional ones commented out, so a new component previews at once.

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
 * A preview file for `screen` (the component's name) with `props`: each required prop with a value
 * of its type, each optional one commented out, and a commented `$slots` line.
 */
export function previewFileText(screen: string, props: readonly DeclaredProp[]): string {
  const key = (name: string) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : `'${name}'`);
  const lines = props.map(
    (prop) => `${prop.required ? '' : '// '}${key(prop.name)}: ${VALUES[prop.type](prop.name)},`,
  );
  return [
    `// Props of ${screen} in the component preview. Each export is a variant: an object of props,`,
    '// picked in the preview panel. `$slots` gives its slots (a text, or a function returning nodes).',
    '// Only the dev preview reads this file.',
    'export default {',
    ...[...lines, "// $slots: { default: 'Text' },"].map((line) => `    ${line}`),
    '};',
    '',
  ].join('\n');
}

// The skeleton of an Ink story: what its translations must share for a save and a language switch
// to work (`Dialogue.setLocale` moves the Ink state to the other story). No imports: the VS Code
// extension bundles this file too; `compileInk` reports syntax errors.

/** A place in a story file. */
export interface InkPlace {
  file: string;
  line: number;
}

/** One choice line. */
export interface InkChoice extends InkPlace {
  /** Number of `*` or `+`. */
  depth: number;
  /** `+`: stays available after being picked. */
  sticky: boolean;
  /** Starts with a `{condition}`. */
  conditional: boolean;
}

/** A knot, a stitch (`knot.stitch`), or the start of the story (empty name). */
export interface InkSection extends InkPlace {
  name: string;
  /** Number of parameters. */
  params: number;
  choices: InkChoice[];
  /** Labelled choices and gathers (`(label)`). */
  labels: Map<string, InkPlace>;
}

/** A `VAR`, `CONST` or `LIST`. */
export interface InkVariable extends InkPlace {
  name: string;
  kind: 'VAR' | 'CONST' | 'LIST';
  /** Type of the first value: `text`, `number`, `true/false`, `divert`, or the items of a list. */
  type: string;
}

/** The skeleton of a story and its `INCLUDE`d files. */
export interface InkStructure {
  files: string[];
  sections: Map<string, InkSection>;
  variables: Map<string, InkVariable>;
}

const NAME = '[\\p{L}\\p{N}_]+';
const KNOT = new RegExp(
  `^\\s*={2,}\\s*(?:function\\s+)?(${NAME})\\s*(?:\\(([^)]*)\\))?\\s*=*\\s*$`,
  'u',
);
const STITCH = new RegExp(`^\\s*=\\s*(${NAME})\\s*(?:\\(([^)]*)\\))?\\s*$`, 'u');
const CHOICE = new RegExp(`^\\s*((?:[*+]\\s*)+)(?:\\(\\s*(${NAME})\\s*\\))?\\s*(\\{)?`, 'u');
const GATHER = new RegExp(`^\\s*(?:-(?!>)\\s*)+\\(\\s*(${NAME})\\s*\\)`, 'u');
const VARIABLE = new RegExp(`^\\s*(VAR|CONST|LIST)\\s+(${NAME})\\s*=\\s*(.*)$`, 'u');

function typeOf(kind: InkVariable['kind'], value: string): string {
  const text = value.trim();
  if (kind === 'LIST')
    return text
      .split(',')
      .map((item) => item.replace(/[()\s]/g, ''))
      .join(', ');
  if (text.startsWith('"')) return 'text';
  if (/^-?\d/.test(text)) return 'number';
  if (text === 'true' || text === 'false') return 'true/false';
  return text.startsWith('->') ? 'divert' : 'expression';
}

const count = (params: string | undefined) => (params?.trim() ? params.split(',').length : 0);

/**
 * Reads the structure of a story.
 *
 * @param file - Path of the main file, with forward slashes.
 * @param read - Returns the text of a file, `undefined` when it does not exist.
 */
export function inkStructure(
  file: string,
  read: (path: string) => string | undefined,
): InkStructure {
  const start: InkSection = { name: '', params: 0, choices: [], labels: new Map(), file, line: 1 };
  const out: InkStructure = { files: [], sections: new Map([['', start]]), variables: new Map() };
  const base = file.slice(0, file.lastIndexOf('/') + 1);
  const visit = (path: string) => {
    if (out.files.includes(path)) return;
    const source = read(path);
    if (source === undefined) return;
    out.files.push(path);
    const text = source.replace(/\/\*[^]*?\*\/|\/\/[^\n]*/g, (c) => c.replace(/[^\n]/g, ' '));
    // Text before the first knot of an included file belongs to the start of the story.
    let knot = '';
    let section = start;
    const open = (name: string, params: string | undefined, line: number) => {
      section = { name, params: count(params), choices: [], labels: new Map(), file: path, line };
      out.sections.set(name, section);
    };
    for (const [index, row] of text.split(/\r?\n/).entries()) {
      const place = { file: path, line: index + 1 };
      const include = /^\s*INCLUDE\s+(.+?)\s*$/.exec(row);
      if (include) {
        visit(normalize(base + include[1]!));
        continue;
      }
      let match = KNOT.exec(row);
      if (match) {
        knot = match[1]!;
        open(knot, match[2], place.line);
        continue;
      }
      match = STITCH.exec(row);
      if (match) {
        open(knot ? `${knot}.${match[1]!}` : match[1]!, match[2], place.line);
        continue;
      }
      match = VARIABLE.exec(row);
      if (match) {
        const kind = match[1] as InkVariable['kind'];
        const name = match[2]!;
        out.variables.set(name, { ...place, name, kind, type: typeOf(kind, match[3]!) });
        continue;
      }
      match = CHOICE.exec(row);
      if (match) {
        const bullets = match[1]!.replace(/\s/g, '');
        section.choices.push({
          ...place,
          depth: bullets.length,
          sticky: bullets.endsWith('+'),
          conditional: !!match[3],
        });
        if (match[2]) section.labels.set(match[2], place);
        continue;
      }
      match = GATHER.exec(row);
      if (match) section.labels.set(match[1]!, place);
    }
  };
  visit(file);
  return out;
}

function normalize(path: string): string {
  const out: string[] = [];
  for (const part of path.split('/')) {
    if (part === '..' && out.length > 0 && out.at(-1) !== '..') out.pop();
    else if (part !== '.' && (part !== '' || out.length === 0)) out.push(part);
  }
  return out.join('/');
}

/** One difference between two versions of a story. */
export interface InkDifference extends InkPlace {
  rule: 'ink-knot' | 'ink-stitch' | 'ink-choice' | 'ink-variable' | 'ink-label';
  message: string;
}

const at = (place: InkPlace) => `${place.file}:${place.line}`;

function describeChoice(choice: InkChoice): string {
  return `${choice.conditional ? 'a conditional' : 'an unconditional'} level ${choice.depth} "${choice.sticky ? '+' : '*'}" choice`;
}

/**
 * What `other` has more, less or different than `reference`. Every difference points at a line of
 * `other` and names the matching line of the reference.
 */
export function compareInk(reference: InkStructure, other: InkStructure): InkDifference[] {
  const out: InkDifference[] = [];
  const main = { file: other.files[0] ?? '', line: 1 };
  const kindOf = (name: string) =>
    name.includes('.')
      ? ({ rule: 'ink-stitch', what: 'stitch' } as const)
      : ({ rule: 'ink-knot', what: 'knot' } as const);

  for (const [name, section] of reference.sections) {
    const { rule, what } = kindOf(name);
    const mine = other.sections.get(name);
    if (!mine) {
      // A missing knot explains its missing stitches.
      const knot = name.split('.')[0]!;
      if (knot !== name && !other.sections.has(knot)) continue;
      const near = other.sections.get(knot) ?? main;
      out.push({
        file: near.file,
        line: near.line,
        rule,
        message: `The ${what} "${name}" is missing (${at(section)}).`,
      });
      continue;
    }
    const where = name ? `the ${what} "${name}"` : 'the start of the story';
    if (mine.params !== section.params)
      out.push({
        file: mine.file,
        line: mine.line,
        rule,
        message: `"${name}" takes ${mine.params} parameter${mine.params === 1 ? '' : 's'}, ${section.params} in ${at(section)}.`,
      });
    if (mine.choices.length !== section.choices.length) {
      const first = mine.choices[0] ?? mine;
      out.push({
        file: first.file,
        line: first.line,
        rule: 'ink-choice',
        message: `${where[0]!.toUpperCase()}${where.slice(1)} has ${mine.choices.length} choice${mine.choices.length === 1 ? '' : 's'}, ${section.choices.length} in ${at(section.choices[0] ?? section)}.`,
      });
    } else {
      section.choices.forEach((choice, i) => {
        const same = mine.choices[i]!;
        if (
          same.depth !== choice.depth ||
          same.sticky !== choice.sticky ||
          same.conditional !== choice.conditional
        )
          out.push({
            file: same.file,
            line: same.line,
            rule: 'ink-choice',
            message: `Choice ${i + 1} of ${where} is ${describeChoice(same)}, ${describeChoice(choice)} in ${at(choice)}.`,
          });
      });
    }
    for (const [label, place] of section.labels)
      if (!mine.labels.has(label))
        out.push({
          file: mine.file,
          line: mine.line,
          rule: 'ink-label',
          message: `The label "(${label})" is missing from ${where} (${at(place)}).`,
        });
    for (const [label, place] of mine.labels)
      if (!section.labels.has(label))
        out.push({
          ...place,
          rule: 'ink-label',
          message: `The label "(${label})" is not in ${at(section)}.`,
        });
  }
  for (const [name, section] of other.sections) {
    if (reference.sections.has(name)) continue;
    const { rule, what } = kindOf(name);
    if (rule === 'ink-stitch' && !reference.sections.has(name.split('.')[0]!)) continue;
    out.push({
      file: section.file,
      line: section.line,
      rule,
      message: `The ${what} "${name}" is not in ${reference.files[0]}.`,
    });
  }

  for (const [name, variable] of reference.variables) {
    const mine = other.variables.get(name);
    if (!mine)
      out.push({
        ...main,
        rule: 'ink-variable',
        message: `${variable.kind} ${name} is missing (${at(variable)}).`,
      });
    else if (mine.kind !== variable.kind || mine.type !== variable.type)
      out.push({
        file: mine.file,
        line: mine.line,
        rule: 'ink-variable',
        message: `${name} is a ${mine.kind} (${mine.type}), a ${variable.kind} (${variable.type}) in ${at(variable)}.`,
      });
  }
  for (const [name, variable] of other.variables)
    if (!reference.variables.has(name))
      out.push({
        file: variable.file,
        line: variable.line,
        rule: 'ink-variable',
        message: `${variable.kind} ${name} is not in ${reference.files[0]}.`,
      });
  return out;
}

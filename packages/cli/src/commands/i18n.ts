import { resolve } from 'node:path';
import type { CAC } from 'cac';
import { checkI18n, type I18nReport } from '../i18n/check';
import { compileInk } from '../ink';
import { loadGameConfig } from '../project';

const color = !!process.stdout.isTTY && !process.env.NO_COLOR;

/** The fallback language of `game.config.ts`, or why it could not be read. */
async function configuredFallback(root: string): Promise<{ fallback?: string; note?: string }> {
  try {
    const config = (await loadGameConfig(root)) as { locales?: { fallback?: string } };
    return { fallback: config.locales?.fallback };
  } catch (error) {
    return {
      note: `game.config.ts did not load, so "en" is taken as the fallback language: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/** Runs every localization check on a game, Ink syntax included. */
export async function runI18nCheck(root: string): Promise<I18nReport> {
  const { fallback, note } = await configuredFallback(root);
  const report = checkI18n(root, { ...(fallback && { fallback }), compileInk });
  if (note) report.notes.unshift(note);
  return report;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Human-readable report, grouped by file: `line  severity  message  (rule)`. */
export function formatI18n(report: I18nReport, withColor = false): string {
  const paint = (code: number, text: string) => (withColor ? `\x1b[${code}m${text}\x1b[0m` : text);
  const severities = {
    error: paint(31, 'error  '),
    warning: paint(33, 'warning'),
    info: paint(36, 'info   '),
  };
  const lines = [
    `${plural(report.languages.length, 'language')} (${report.languages.join(', ') || 'none'}), ${plural(report.keys, 'key')}, ${report.stories.length === 1 ? '1 story' : `${report.stories.length} stories`}`,
  ];
  for (const issue of report.issues)
    lines.push(
      `${issue.file}:${issue.line}  ${severities[issue.severity]}  ${issue.message}  ${paint(2, `(${issue.rule})`)}`,
    );
  if (report.dynamic.length > 0 && report.issues.some((i) => i.rule === 'possibly-unused-key')) {
    lines.push(paint(2, 'Keys built at run time, which this check cannot follow:'));
    for (const { file, line, pattern } of report.dynamic)
      lines.push(paint(2, `  ${file}:${line}  ${pattern}`));
  }
  lines.push(...report.notes.map((note) => paint(2, note)));
  const number = (severity: string) => report.issues.filter((i) => i.severity === severity).length;
  lines.push(
    report.issues.length === 0
      ? paint(32, 'No problems found.')
      : `${plural(number('error'), 'error')}, ${plural(number('warning'), 'warning')}, ${number('info')} to look at.`,
  );
  return lines.join('\n');
}

/** i18n check. */
export function registerI18nCommand(cli: CAC): void {
  cli
    .command('i18n <action> [root]', 'Check the translations: `i18n check` compares every language')
    .option('--json', 'Print the report as JSON')
    .action(async (action: string, root: string | undefined, options: { json?: boolean }) => {
      if (action !== 'check')
        throw new Error(`Unknown action "${action}". Use \`blacklight i18n check\`.`);
      const report = await runI18nCheck(resolve(root ?? '.'));
      console.log(options.json ? JSON.stringify(report, null, 2) : formatI18n(report, color));
      if (report.issues.some((i) => i.severity === 'error')) process.exitCode = 1;
    });
}

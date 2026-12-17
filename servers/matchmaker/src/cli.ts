#!/usr/bin/env node
// `blacklight-matchmaker` command and Docker entry point.
//   blacklight-matchmaker            starts the server
//   blacklight-matchmaker simulate   tries the configuration on made-up players (--help)
// Configuration by environment: BLACKLIGHT_MATCHMAKER_CONFIG (./matchmaker.json when it exists),
// _PORT (5361), _HOST (0.0.0.0), _MAX_PEERS, _MAX_PER_ADDRESS, _TRUST_PROXY (false), _STATS_TOKEN.
// The configuration is read again when the file changes and on SIGHUP.
import { readFile } from 'node:fs/promises';
import { unwatchFile, watchFile } from 'node:fs';
import { parseArgs } from 'node:util';
import { loadConfig } from './load';
import { startMatchmaker } from './server';
import { simulate, type Population, type SimulationReport, type Spread } from './simulate';

const env = (name: string) => process.env[`BLACKLIGHT_MATCHMAKER_${name}`] || undefined;

function numberFrom(name: string, raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (raw !== '' && Number.isFinite(value) && value >= 0) return value;
  throw new Error(`${name} must be a number, got "${raw}".`);
}

const fromEnv = (name: string) => numberFrom(`BLACKLIGHT_MATCHMAKER_${name}`, env(name));

async function serve(): Promise<void> {
  const path = env('CONFIG');
  const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);
  const load = () =>
    loadConfig(path, { connections: fromEnv('MAX_PEERS'), perAddress: fromEnv('MAX_PER_ADDRESS') });
  const server = await startMatchmaker({
    config: await load(),
    port: fromEnv('PORT'),
    host: env('HOST'),
    trustProxy: env('TRUST_PROXY') === 'true',
    statsToken: env('STATS_TOKEN'),
    log,
  });
  console.log(`Blacklight matchmaker listening on port ${server.port}`);
  const reload = () => {
    load()
      .then((config) => {
        server.configure(config);
        log('configuration read again');
      })
      .catch((error: unknown) =>
        log(`configuration not changed: ${error instanceof Error ? error.message : String(error)}`),
      );
  };
  const file = path ?? 'matchmaker.json';
  // By polling: it also works for a folder mounted in a container.
  watchFile(file, { interval: 2000 }, (now, before) => {
    if (now.mtimeMs !== before.mtimeMs && now.mtimeMs > 0) reload();
  });
  process.on('SIGHUP', reload);
  const stop = () => {
    console.log('Stopping the matchmaker');
    unwatchFile(file);
    void server.close().then(() => process.exit(0));
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

const HELP = `blacklight-matchmaker simulate [configuration] [options]

Runs the configuration on made-up players and prints waits, skill gaps, latency and who found nobody.

  --game <id>           game of the configuration (the first one)
  --mode <name>         mode of the game (the first one)
  --per-minute <n>      parties that start a search, per minute (10)
  --minutes <n>         simulated time (60)
  --seed <n>            the same seed gives the same report (1)
  --population <file>   JSON: perMinute, minutes, rating, deviation, parties, places, roles, leave
  --json                print the report as JSON`;

function table(report: SimulationReport): string {
  const line = (name: string, s: Spread, unit: string) =>
    `${name.padEnd(14)}${[s.median, s.p90, s.max].map((v) => `${v}${unit}`.padStart(10)).join('')}`;
  const share = (n: number) => `${n} (${Math.round((100 * n) / Math.max(1, report.parties))} %)`;
  return [
    `parties       ${report.parties}`,
    `played        ${share(report.matched)}`,
    `found nobody  ${share(report.unmatched)}`,
    `left          ${share(report.left)}`,
    `waiting       ${share(report.waiting)}`,
    `matches       ${report.matches}, ${report.players} players on average, ${report.bots} bots, ${report.failed} fell through`,
    '',
    `${' '.repeat(14)}${['median', '90 %', 'max'].map((v) => v.padStart(10)).join('')}`,
    line('wait', report.wait, ' s'),
    line('skill gap', report.skillGap, ''),
    line('team gap', report.balance, ''),
    line('latency', report.latency, ' ms'),
  ].join('\n');
}

async function runSimulation(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      game: { type: 'string' },
      mode: { type: 'string' },
      'per-minute': { type: 'string' },
      minutes: { type: 'string' },
      seed: { type: 'string' },
      population: { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) return console.log(HELP);
  const population = values.population
    ? (JSON.parse(await readFile(values.population, 'utf8')) as Population)
    : {};
  const given = {
    game: values.game,
    mode: values.mode,
    perMinute: numberFrom('--per-minute', values['per-minute']),
    minutes: numberFrom('--minutes', values.minutes),
    seed: numberFrom('--seed', values.seed),
  };
  const set = Object.entries(given).filter(([, value]) => value !== undefined);
  const report = simulate(await loadConfig(positionals[0] ?? env('CONFIG')), {
    ...population,
    ...(Object.fromEntries(set) as Partial<typeof given> as object),
  });
  console.log(values.json ? JSON.stringify(report, null, 2) : table(report));
}

// No top-level await: the Docker bundle is CommonJS.
const [command, ...rest] = process.argv.slice(2);
const run =
  command === 'simulate'
    ? runSimulation(rest)
    : command === undefined
      ? serve()
      : Promise.reject(new Error(`Unknown command "${command}". There is one: simulate.`));
run.catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

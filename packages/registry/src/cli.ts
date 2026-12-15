#!/usr/bin/env node
// `blacklight-registry validate|build`: run by the index repository's CI.
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  RegistryError,
  buildMarket,
  localPackuments,
  npmPackuments,
  releaseTarballs,
  validateIndex,
  type PackumentSource,
} from './build';

const USAGE = `Usage:
  blacklight-registry validate [dir] [--local <folder>...]
  blacklight-registry build [dir] --out <dir> [--local <folder>...] [--release-url <url>] [--community]

[dir] is the index repository (holding entries/), default ".".
--local reads packages from local folders instead of npm (a package folder, or a folder of
package folders such as packages/modules).
--release-url points the official modules at the tarballs of a release folder
(<url>/blacklight-module-<name>-<version>.tgz) instead of npm.
--community also lists Community items: npm packages with a blacklight-module, blacklight-assets,
blacklight-object or blacklight-template keyword and GitHub repositories with the blacklight-plugin
topic (GITHUB_TOKEN raises GitHub's rate limit). Invalid ones are reported in v1/rejected.json.
[dir]/blocked.json lists packages and repositories never listed.`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string' },
      local: { type: 'string', multiple: true },
      'release-url': { type: 'string' },
      community: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, dir = '.'] = positionals;
  if (values.help || !command) {
    console.log(USAGE);
    return;
  }
  const entries = join(resolve(dir), 'entries');
  const local = values.local?.length
    ? localPackuments(values.local.map((folder) => resolve(folder)))
    : undefined;
  const npm = npmPackuments();
  // Community packages are on npm even when the official ones are read from disk.
  const packument: PackumentSource = !local
    ? npm
    : values.community
      ? async (name) => (await local(name)) ?? npm(name)
      : local;

  if (command === 'validate') {
    const issues = await validateIndex(entries, { packument });
    if (issues.length > 0) throw new RegistryError(issues);
    console.log('The registry index is valid.');
  } else if (command === 'build') {
    if (!values.out)
      throw new Error('`build` needs --out <dir>, the folder to write the static API to.');
    const release = values['release-url'];
    const { index, rejected } = await buildMarket(entries, resolve(values.out), {
      packument,
      community: values.community === true,
      tarball: release
        ? releaseTarballs(release, (name) => name.startsWith('@blacklight/module-'))
        : undefined,
    });
    const community = index.modules.filter((m) => m.tier === 'community').length;
    console.log(
      `Wrote ${index.modules.length} items (${community} community) to ${resolve(values.out)}/v1/.${values.community ? ` ${rejected.length} rejected, see v1/rejected.json.` : ''}`,
    );
  } else {
    throw new Error(`Unknown command "${command}".\n\n${USAGE}`);
  }
}

main().catch((error: unknown) => {
  console.error(`blacklight-registry: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});

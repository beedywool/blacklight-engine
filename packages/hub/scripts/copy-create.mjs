// Puts create-blacklight (its built CLI, templates and shared files) into the app's resources: the
// hub creates projects with the scaffolder of the engine release it ships with.
import { cpSync, existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const from = fileURLToPath(new URL('../../create/', import.meta.url));
const to = fileURLToPath(new URL('../src-tauri/resources/create-blacklight/', import.meta.url));
if (!existsSync(`${from}dist/index.js`) || !existsSync(`${from}templates`))
  throw new Error(
    'create-blacklight is not built: run `pnpm --filter create-blacklight build` first.',
  );
rmSync(to, { recursive: true, force: true });
for (const part of ['dist', 'templates', 'shared', 'package.json'])
  cpSync(`${from}${part}`, `${to}${part}`, {
    recursive: true,
    filter: (src) =>
      !/[\\/](node_modules|\.blacklight|dist-test)([\\/]|$)/.test(src.slice(from.length)),
  });
console.log(`create-blacklight copied to ${to}`);

// Copies the engine's JSON Schemas next to the extension: `jsonValidation` needs files inside the
// extension package (games may not be installed yet when a file is opened).
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const to = join(import.meta.dirname, '..', 'schema');
mkdirSync(to, { recursive: true });
for (const name of ['core', 'procgen', 'skeletal']) {
  const from = join(import.meta.dirname, '..', '..', name, 'schema');
  for (const file of readdirSync(from))
    if (file.endsWith('.schema.json')) copyFileSync(join(from, file), join(to, file));
}

// Images of the official modules, for the Plugins view and "Add Module…" (a module that is not
// installed yet has no folder to read its icon from).
const modules = join(import.meta.dirname, '..', '..', 'modules');
const images = join(import.meta.dirname, '..', 'media', 'modules');
mkdirSync(images, { recursive: true });
for (const name of readdirSync(modules))
  if (existsSync(join(modules, name, 'icon.svg')))
    copyFileSync(join(modules, name, 'icon.svg'), join(images, `${name}.svg`));

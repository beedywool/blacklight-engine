// Copies the engine's JSON Schemas next to the extension: `jsonValidation` needs files inside the
// extension package (games may not be installed yet when a file is opened).
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const from = join(import.meta.dirname, '..', '..', 'core', 'schema');
const to = join(import.meta.dirname, '..', 'schema');
mkdirSync(to, { recursive: true });
for (const file of readdirSync(from))
  if (file.endsWith('.schema.json')) copyFileSync(join(from, file), join(to, file));

// The official codicons font for the webviews' toolbar icons (VS Code does not share its own).
const codicons = join(import.meta.dirname, '..', 'node_modules', '@vscode', 'codicons', 'dist');
const icons = join(import.meta.dirname, '..', 'media', 'codicons');
mkdirSync(icons, { recursive: true });
for (const file of ['codicon.css', 'codicon.ttf'])
  copyFileSync(join(codicons, file), join(icons, file));

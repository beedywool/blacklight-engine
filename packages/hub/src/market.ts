// How market items read in the window: their kind's label and icon, where their source is, and the
// order of each tab (Verified by name, Community by downloads).
import type { IconName } from '@beedywool/kit/components/Icon.vue';
import type { ItemKind, RegistryModule } from './api';

export const KIND_TEXT: Record<ItemKind, { label: string; plural: string; icon: IconName }> = {
  module: { label: 'Module', plural: 'Modules', icon: 'plugin' },
  assets: { label: 'Assets', plural: 'Assets', icon: 'assets' },
  object: { label: 'Object', plural: 'Objects', icon: 'object' },
  template: { label: 'Template', plural: 'Templates', icon: 'template' },
};
export const KINDS = Object.keys(KIND_TEXT) as ItemKind[];

/** The page that shows an item's code or files: its repository, else its GitHub or npm page. */
export function sourceUrl(item: RegistryModule): string | undefined {
  if (item.repository?.startsWith('https://')) return item.repository;
  if (item.source?.type === 'github') return `https://github.com/${item.source.repo}`;
  if (item.source?.type === 'npm') return `https://www.npmjs.com/package/${item.source.package}`;
  return undefined;
}

/** Where `blacklight add` puts an item's files, said in a sentence. */
export function addsWhat(item: RegistryModule): string {
  switch (item.kind) {
    case 'assets':
      return `Copies its files into assets/${item.name}/ of the project; they are yours to change.`;
    case 'object':
      return 'Copies its objects into objects/ (and its behaviors into behaviors/); the code is yours to change.';
    default:
      return 'Installs its package and lists it under modules in game.config.ts.';
  }
}

export function byName(a: RegistryModule, b: RegistryModule): number {
  return a.name.localeCompare(b.name);
}

export function byDownloads(a: RegistryModule, b: RegistryModule): number {
  return (b.downloads ?? 0) - (a.downloads ?? 0) || byName(a, b);
}

/** 1240 → "1.2k". */
export function shortCount(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1).replace(/\.0$/, '')}k` : String(n);
}

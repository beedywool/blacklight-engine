// The hub's identity for the kit: name, wordmark, mark, sections and theme. main.ts hands them to
// the kit; the pages read NAV and APP here.
import type { KitApp, KitMark, ThemeConfig } from '@beedywool/kit';
import type { NavItem } from '@beedywool/kit/components/AppShell.vue';
import { BLACKLIGHT_SEED, blacklightRoles } from './theme';

export const APP = {
  name: 'Blacklight Hub',
  brand: 'BLACKLIGHT HUB',
  /** Prefix of what the kit keeps in localStorage */
  id: 'blacklighthub',
  description: 'Create and manage Blacklight Engine games.',
} as const satisfies KitApp & { description: string };

/** The hanging bulb of BlackLight's logo, the same glyph as the app icon (scripts/build-app-icons.mjs) */
export const MARK: KitMark = { glyph: 'bulb' };

/** Four sections: all in the bottom bar on a narrow window, no hub. */
export const NAV: NavItem[] = [
  { to: '/', label: 'Projects', icon: 'project', also: ['/projects'] },
  { to: '/plugins', label: 'Plugins', icon: 'plugin' },
  { to: '/versions', label: 'Versions', icon: 'versions' },
  { to: '/settings', label: 'Settings', icon: 'settings' },
];

/**
 * BlackLight's look, always: its grey seed drawn dark in Material's monochrome scheme (theme.ts). No
 * Appearance card: there is no seed or mode to choose.
 */
export const THEME: ThemeConfig = {
  storageKey: 'blacklighthub.blacklight',
  defaultSeed: BLACKLIGHT_SEED,
  defaultMode: 'dark',
  extraRoles: blacklightRoles,
};

/** The engine's repository: releases, the hub's own updates, the docs. */
export const REPOSITORY = 'beedywool/blacklight-engine';
export const DOCS_URL = 'https://beedywool.github.io/blacklight-engine/';

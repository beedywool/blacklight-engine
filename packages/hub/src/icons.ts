// The hub's own icon names, on top of the kit's (BASE_ICONS), typed everywhere `<Icon name>` is
// used. Add a name here and run `pnpm icons`: it rebuilds the font subset in src/assets/fonts.
import type { IconMap } from '@beedywool/kit';

export const ICONS = {
  bulb: 'lightbulb',
  project: 'folder',
  folderOpen: 'folder_open',
  plugin: 'extension',
  versions: 'deployed_code',
  code: 'code',
  terminal: 'terminal',
  stop: 'stop',
  build: 'construction',
  doctor: 'stethoscope',
  upgrade: 'upgrade',
  web: 'language',
  windows: 'desktop_windows',
  mac: 'laptop_mac',
  linux: 'computer',
  android: 'android',
  ios: 'phone_iphone',
  steam: 'sports_esports',
  scene: 'movie',
  object: 'category',
  docs: 'menu_book',
  verified: 'verified',
  store: 'storefront',
  template: 'dashboard_customize',
  assets: 'photo_library',
} as const satisfies IconMap;

declare module '@beedywool/kit/lib/icons' {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface IconRegistry extends Record<keyof typeof ICONS, true> {}
}

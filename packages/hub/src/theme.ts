// BlackLight's look: the SSO is black, white and greys (its style.css), not a colour. Material's tonal
// spot gives every seed a hue, even a grey one, so every role is computed again from Material's
// monochrome scheme (kit ThemeConfig.extraRoles, applied after the kit's roles), whatever seed is
// stored. Always dark, like the SSO. Settings has no Appearance card.
import {
  Hct,
  MaterialDynamicColors as C,
  SchemeMonochrome,
  argbFromHex,
} from '@material/material-color-utilities';
import { tone } from '@beedywool/kit/lib/theme';

/** BlackLight SSO's primary (#454545): the app's seed */
export const BLACKLIGHT_SEED = '#454545';

// The kit's roles (lib/theme.ts), the same names
const ROLES = {
  '--surface': C.surface,
  '--scc': C.surfaceContainerLowest,
  '--scl': C.surfaceContainerLow,
  '--sc': C.surfaceContainer,
  '--sch': C.surfaceContainerHigh,
  '--schh': C.surfaceContainerHighest,
  '--primary': C.primary,
  '--on-primary': C.onPrimary,
  '--pc': C.primaryContainer,
  '--on-pc': C.onPrimaryContainer,
  '--secc': C.secondaryContainer,
  '--on-secc': C.onSecondaryContainer,
  '--tertiary': C.tertiary,
  '--on-tertiary': C.onTertiary,
  '--tc': C.tertiaryContainer,
  '--on-tc': C.onTertiaryContainer,
  '--error': C.error,
  '--on-error': C.onError,
  '--ec': C.errorContainer,
  '--on-ec': C.onErrorContainer,
  '--on-surface': C.onSurface,
  '--on-sv': C.onSurfaceVariant,
  '--outline': C.outline,
  '--outline-v': C.outlineVariant,
};

export function blacklightRoles(): Record<string, string> {
  const mono = new SchemeMonochrome(Hct.fromInt(argbFromHex(BLACKLIGHT_SEED)), true, 0);
  const out: Record<string, string> = {};
  for (const [name, role] of Object.entries(ROLES)) out[name] = tone(mono, role);
  // The browser's bar follows the surface, like the kit does with its own
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', out['--surface'] ?? '');
  return out;
}

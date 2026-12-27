/**
 * Who decides the naming style (A1.14; docs/design/DESIGN.md § Naming styles). One pure function, called by the
 * app and the CLI, so no surface can disagree with another. The app is a local app (2026-11-17): there is no
 * organization to lock the style and no hub to set a default, so it is
 *
 *   1. the person's own choice (Settings › Appearance › Naming style; the CLI's `namingStyle` setting);
 *   2. otherwise the brand pack's default (`brand.personalization.namingStyle`: a host that brings its own brand
 *      makes the public default a one-line choice);
 *   3. otherwise `cuck` (the product's joke is on by default).
 *
 * Then the language: a catalog that has no `cuck` wording (Spanish and Portuguese ship `standard` only, until
 * someone writes theirs) always shows `standard`, whatever was decided above.
 */
import type { NamingStyle } from './types.ts';
import { NAMING_STYLES } from './types.ts';

/** What the deciders say; each is absent (`null`/`undefined`) until somebody says something. */
export interface NamingStyleInputs {
  /** The person's own setting. */
  readonly person?: NamingStyle | null;
  /** The brand pack's default for people who have not chosen. */
  readonly brandDefault?: NamingStyle | null;
  /** The styles the active language has wording for (every language has `standard`). Default: both. */
  readonly languageStyles?: readonly NamingStyle[];
}

export const DEFAULT_NAMING_STYLE: NamingStyle = 'cuck';

export function isNamingStyle(value: unknown): value is NamingStyle {
  return typeof value === 'string' && (NAMING_STYLES as readonly string[]).includes(value);
}

export function resolveNamingStyle(inputs: NamingStyleInputs = {}): NamingStyle {
  const decided: NamingStyle = inputs.person ?? inputs.brandDefault ?? DEFAULT_NAMING_STYLE;
  const available = inputs.languageStyles ?? NAMING_STYLES;
  return available.includes(decided) ? decided : 'standard';
}

/**
 * The key of one style's text: a styled string is a catalog node `{ cuck, standard }`, so the text for `key` in a
 * style is `<key>.<style>` (the parity test, tests/unit/copy/naming-styles.test.ts, fails the build when a styled
 * node lacks either).
 */
export const styledKey = (key: string, style: NamingStyle): string => `${key}.${style}`;

/**
 * The naming style in the app (A1.14; docs/design/DESIGN.md § Naming styles): the person's choice (Settings ›
 * Appearance › Naming style, kept with the other personalisation choices: config/personalize.ts › `namingStyle`), else
 * the brand pack's default (`brand.personalization.namingStyle`), else `cuck`, then the active language's rule — all
 * through the one resolver the CLI uses too (`resolveNamingStyle`, @cuckcode/ui/commands).
 *
 * A styled text is a catalog node `{ cuck, standard }` (the vocabulary, brand/vocabulary.ts, and every command's
 * title and description): `useStyledCopy()` reads one by its node key in the style that applies.
 */
import { brand } from '#brand';
import { LOCALES } from '../../../config/locales.ts';
import type { NamingStyleChoice } from '../../../config/personalize.ts';
import { LOCALE_ID, useCopy, type CopyKey, type CopyText } from '../../copy/index.ts';
import { usePersonalization } from '../../theme/index.ts';
import { resolveNamingStyle, styledKey, type NamingStyle } from '@cuckcode/ui/commands';

/** A key's node when it is the `cuck` leaf of a styled text that has its `standard` leaf too (distributes). */
type StyledNodeOf<K> = K extends `${infer Node}.cuck` ? (`${Node}.standard` extends CopyKey ? Node : never) : never;

/** The node key of every styled text of the catalog (`vocab.agent`, `commands.run.stop.title`). */
export type StyledCopyKey = StyledNodeOf<CopyKey>;

/** The styles the language of this page load has wording for (config/locales.ts; unknown: standard only). */
export function languageStyles(localeId: string = LOCALE_ID): readonly NamingStyle[] {
  return LOCALES.find((locale) => locale.id === localeId)?.styles ?? ['standard'];
}

/** The brand pack's default, for people who have not chosen. */
export const BRAND_NAMING_STYLE: NamingStyle | null =
  (brand.personalization as { readonly namingStyle?: NamingStyle }).namingStyle ?? null;

/** The style a stored choice resolves to in a language. Pure: the setting's preview and tests call it directly. */
export function namingStyleOf(
  choice: NamingStyleChoice,
  styles: readonly NamingStyle[] = languageStyles(),
  brandDefault: NamingStyle | null = BRAND_NAMING_STYLE,
): NamingStyle {
  return resolveNamingStyle({ person: choice === 'default' ? null : choice, brandDefault, languageStyles: styles });
}

/** The naming style that applies now; re-renders when the person changes it (on this device or another tab). */
export function useNamingStyle(): NamingStyle {
  return namingStyleOf(usePersonalization().namingStyle);
}

type StyledT = (key: StyledCopyKey, params?: Readonly<Record<string, string | number>>) => CopyText;

/** `ts('vocab.agent')`: a styled text in the style that applies (`the Bull`, or `the agent`). */
export function useStyledCopy(): StyledT {
  const t = useCopy() as (key: string, params?: Readonly<Record<string, string | number>>) => CopyText;
  const style = useNamingStyle();
  return (key, params) => t(styledKey(key, style), params);
}

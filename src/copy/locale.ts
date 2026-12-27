/**
 * Which language the app shows (config/locales.ts), decided once per page load, before any module builds an `Intl`
 * formatter: the user's stored choice (capability `i18n.languagePicker`), else the first of the system's languages
 * the app ships, else the source language. Changing it stores the choice and reloads (src/app/i18n), so every
 * formatter, cached render and lazy chunk starts again in the new language — nothing is half-translated.
 *
 * Pure functions plus two storage helpers; src/copy/index.ts calls `startupLocale()` at module load.
 */
import { CAPABILITIES } from '../../config/capabilities.ts';
import { LOCALES, SOURCE_LOCALE, type LocaleDefinition, type LocaleId } from '../../config/locales.ts';
import { STORAGE_KEYS } from '../../config/storage-keys.ts';
import { storageGet, storageSet } from '../lib/storage.ts';

/** What the user chose: a language, or `system` (follow the device's languages). */
export type LocalePreference = LocaleId | 'system';

/** The language in effect: its catalog id, the tag `Intl` and `<html lang>` use, and its direction. */
export interface ResolvedLocale {
  readonly id: LocaleId;
  readonly tag: string;
  readonly dir: 'ltr' | 'rtl';
}

/** The languages this build offers: dev-only ones (a partial language kept for checks) on dev surfaces only. */
export function availableLocales(devSurfaces: boolean): readonly LocaleDefinition[] {
  return LOCALES.filter((locale: LocaleDefinition) => devSurfaces || locale.devOnly !== true);
}

const primary = (tag: string): string => tag.toLowerCase().split(/[-_]/)[0] ?? '';

/** The first of `languages` (BCP-47 tags, most preferred first) whose language the build offers. */
export function matchLocale(
  languages: readonly string[],
  available: readonly LocaleDefinition[],
): LocaleDefinition | undefined {
  for (const language of languages) {
    const match = available.find((locale) => locale.id === primary(language));
    if (match !== undefined) return match;
  }
  return undefined;
}

export function isLocalePreference(
  value: string | null,
  available: readonly LocaleDefinition[],
): value is LocalePreference {
  return value === 'system' || available.some((locale) => locale.id === value);
}

/** Decides the language: a valid stored choice, else the system's languages, else the source language. */
export function resolveLocale(options: {
  readonly preference: string | null;
  readonly languages: readonly string[];
  readonly available: readonly LocaleDefinition[];
  /** The brand's `app.locale`: the tag of the source language. */
  readonly sourceTag: string;
}): ResolvedLocale {
  const { preference, languages, available, sourceTag } = options;
  const chosen =
    preference !== null && preference !== 'system' ? available.find((locale) => locale.id === preference) : undefined;
  const locale =
    chosen ?? matchLocale(languages, available) ?? available.find((entry) => entry.id === SOURCE_LOCALE) ?? LOCALES[0];
  return { id: locale.id as LocaleId, tag: locale.tag ?? sourceTag, dir: locale.dir };
}

/** The stored choice (`system` when none, when it is no longer offered, or when the picker is switched off). */
export function readLocalePreference(available: readonly LocaleDefinition[]): LocalePreference {
  if (!CAPABILITIES.i18n.languagePicker) return 'system';
  const stored = storageGet(STORAGE_KEYS.locale);
  return isLocalePreference(stored, available) ? stored : 'system';
}

/** Stores the choice; the caller reloads the app for it to take effect. Returns false when storage refused it. */
export function writeLocalePreference(preference: LocalePreference): boolean {
  return storageSet(STORAGE_KEYS.locale, preference);
}

/** The system's languages, most preferred first (none in a worker or Node). */
function systemLanguages(): readonly string[] {
  const nav = (globalThis as { readonly navigator?: { readonly languages?: readonly string[]; language?: string } })
    .navigator;
  if (nav === undefined) return [];
  if (nav.languages !== undefined && nav.languages.length > 0) return nav.languages;
  return nav.language === undefined ? [] : [nav.language];
}

/** The language of this page load (src/copy/index.ts, once). */
export function startupLocale(sourceTag: string): ResolvedLocale {
  const devSurfaces = typeof __DEV_SURFACES__ === 'boolean' && __DEV_SURFACES__;
  const available = availableLocales(devSurfaces);
  return resolveLocale({
    preference: readLocalePreference(available),
    languages: systemLanguages(),
    available,
    sourceTag,
  });
}

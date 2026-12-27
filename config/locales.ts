/**
 * The languages the app ships — THE list to edit to add or remove one (docs/recipes/add-a-language.md). English
 * (`en`) is the source catalog (src/copy/en/); every other entry has a catalog folder src/copy/<id>/ with the same
 * modules and keys, translated, and a loader line in src/copy/catalogs.ts (a lazy chunk: only the chosen language
 * is downloaded).
 *
 * Which one shows: the user's choice in Settings › Language (capability `i18n.languagePicker`, stored on the
 * device), else the first of the system's languages (`navigator.languages`) that is listed here, else `en`. The
 * choice also sets `<html lang dir>` and the locale of every `Intl` formatter (dates, numbers, lists, plurals).
 *
 * `pnpm check:locales` (part of check:static) checks every catalog against English: no key English lacks, the
 * same `{parameters}` in each text, and — for a `complete` language — no key missing (a missing key falls back to
 * English at run time; a `partial` language is allowed to, and the check prints its coverage instead).
 *
 * Dependency-free on purpose: the app, Node tooling and the e2e suite all import it.
 */

export interface LocaleDefinition {
  /** The catalog folder (src/copy/<id>/) and the stored choice: a BCP-47 language subtag. */
  readonly id: string;
  /**
   * The BCP-47 tag for `<html lang>` and `Intl` (region formats: dates, numbers). `null`: the brand's
   * `app.locale` (brand/brand.config.ts) — the source language only.
   */
  readonly tag: string | null;
  /** Writing direction: `rtl` mirrors the layout (logical CSS and DIRECTIONAL_ICONS do the work). */
  readonly dir: 'ltr' | 'rtl';
  /**
   * `source`: English, the catalog every other one is checked against. `complete`: every key is translated
   * (check:locales fails on a missing one). `partial`: missing keys show in English (a beta language, a
   * right-to-left check); never ship a partial language to users without saying so.
   */
  readonly status: 'source' | 'complete' | 'partial';
  /** Offered in dev and e2e builds only (a partial language kept for checks): production builds never list it. */
  readonly devOnly?: boolean;
  /**
   * The naming styles (A1.14) this language has wording for. Every language has `standard`; only English has `cuck`
   * until someone writes the others' versions (Spanish and Portuguese ship `standard` only: the resolver shows
   * `standard` in them whatever the person chose, and check:locales does not require their `.cuck` texts).
   */
  readonly styles: readonly ('cuck' | 'standard')[];
}

export const LOCALES = [
  { id: 'en', tag: null, dir: 'ltr', status: 'source', styles: ['cuck', 'standard'] },
  // German: long compound words, the layout's stress test. `partial` until the translation pass that is due before
  // release (docs/backlog.md): the waves merged after it added English keys.
  { id: 'de', tag: 'de-DE', dir: 'ltr', status: 'partial', styles: ['standard'] },
  // Arabic: the right-to-left check. The shell, settings and common states are translated; the rest falls back.
  { id: 'ar', tag: 'ar', dir: 'rtl', status: 'partial', devOnly: true, styles: ['standard'] },
  // Spanish and Portuguese: complete (A1.16), in the standard naming style only (A1.14).
  { id: 'es', tag: 'es-ES', dir: 'ltr', status: 'complete', styles: ['standard'] },
  { id: 'pt', tag: 'pt-BR', dir: 'ltr', status: 'complete', styles: ['standard'] },
  // @gen:locales (new languages go above this line)
] as const satisfies readonly LocaleDefinition[];

export type LocaleId = (typeof LOCALES)[number]['id'];

/** The source language: its catalog is the reference every other one is checked against and falls back to. */
export const SOURCE_LOCALE: LocaleId = 'en';

/**
 * Copy modules no other language needs: they only appear on dev surfaces (the component gallery), never to users.
 * check:locales neither requires nor checks them (they show in English in every language).
 */
export const UNTRANSLATED_MODULES: readonly string[] = ['gallery'];

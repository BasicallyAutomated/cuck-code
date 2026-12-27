/**
 * The translated catalogs, one lazy chunk each (config/locales.ts lists the languages; English is bundled in
 * src/copy/en). Add a language: one line here (docs/recipes/add-a-language.md). The type makes a language listed
 * in LOCALES without a loader (or a loader for an unlisted one) a compile error.
 */
import type { LocaleId } from '../../config/locales.ts';

export const CATALOG_LOADERS = {
  de: () => import('./de/index.ts').then((module) => module.de),
  ar: () => import('./ar/index.ts').then((module) => module.ar),
  es: () => import('./es/index.ts').then((module) => module.es),
  pt: () => import('./pt/index.ts').then((module) => module.pt),
  // @gen:catalog-loaders (new languages go above this line)
} as const satisfies Readonly<Record<Exclude<LocaleId, 'en'>, () => Promise<unknown>>>;

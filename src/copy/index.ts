/**
 * Copy access. `t(key, params)` returns CopyText; `{appName}` is always available (from the brand).
 * `useCopy()` exists so a future i18n library can swap in behind the same call sites.
 *
 * Languages (config/locales.ts): the language of this page load is decided when this module loads (`LOCALE`,
 * `LOCALE_ID`, `DIRECTION`; src/copy/locale.ts), so every `Intl` formatter built at module load already uses it.
 * English is bundled; another language's catalog is a lazy chunk that main.tsx loads (`loadLocaleCatalog()`)
 * before the first render. A key the active catalog lacks (a partial language) shows in English.
 *
 * English itself arrives in parts: the start-up catalog (./en/core.ts: the shell, the library, the chat, the
 * services, what tabs' manifests show) is bundled; each tab's catalog loads with the tab (its manifest's `copy`,
 * registered here by `registerCopy`). `CopyKey` is every key of the complete catalog (./en/index.ts), so a tab's
 * keys type-check everywhere; dev and e2e builds report a tab key read before its catalog loaded (console.error).
 */
import { brand } from '#brand';
import { SOURCE_LOCALE } from '../../config/locales.ts';
import { CATALOG_LOADERS } from './catalogs.ts';
import type { Catalog } from './en/index.ts';
import { english } from './english.ts';
import { startupLocale } from './locale.ts';
import type { CopyText, LeafPaths, ParamNames, ValueAt } from './types.ts';

export type { CopyText } from './types.ts';
export type CopyKey = LeafPaths<Catalog>;
type UserParams<K extends CopyKey> = Exclude<ParamNames<ValueAt<Catalog, K>>, 'appName'>;
export type CopyParams<K extends CopyKey> = Readonly<Record<UserParams<K>, string | number>>;
/** Keys whose text takes no parameters (titles in data: route, nav, settings and command titles). */
export type PlainCopyKey = { [K in CopyKey]: [UserParams<K>] extends [never] ? K : never }[CopyKey];
type ParamArgs<K extends CopyKey> = [UserParams<K>] extends [never] ? [] : [params: CopyParams<K>];

let active: unknown = english;
const injected: Readonly<Record<string, string>> = { appName: brand.app.name };

function lookupIn(catalog: unknown, key: string): string | undefined {
  let node: unknown = catalog;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

/** Dev and e2e builds: the complete English catalog, to tell a tab key read too early from a misspelled one. */
let complete: unknown;

/** Dev and e2e builds (src/dev/pseudo-locale.ts): report a tab key read before its catalog loaded. */
export function reportEarlyTabKeys(catalog: unknown): void {
  complete = catalog;
}

/** Developer-facing message of a programming error (never shown to users). */
const EARLY_KEY = "copy: a tab's key read before its catalog loaded (declare the manifest's `copy`): ";

/** The active catalog's text, else English's (a partial language), else the key itself. */
function lookup(key: string): string {
  const text = lookupIn(active, key) ?? lookupIn(english, key);
  if (text !== undefined) return text;
  if (__DEV_SURFACES__ && lookupIn(complete, key) !== undefined) {
    // eslint-disable-next-line no-console -- dev and e2e builds only: the e2e console guard fails the test that reads it
    console.error(EARLY_KEY + key);
  }
  return key;
}

export { loadCopy, registerCopy } from './english.ts';

function interpolate(template: string, params: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name] ?? injected[name];
    return value === undefined ? match : String(value);
  });
}

export function t<K extends CopyKey>(key: K, ...args: ParamArgs<K>): CopyText {
  const params = (args[0] ?? {}) as Readonly<Record<string, string | number>>;
  return interpolate(lookup(key), params) as CopyText;
}

/** Hook form (stable identity) for components; swap point for a future i18n provider. */
export function useCopy(): typeof t {
  return t;
}

const resolved = startupLocale(brand.app.locale);

/** BCP-47 locale for Intl formatting and `<html lang>`: the language of this page load (config/locales.ts). */
export const LOCALE: string = resolved.tag;
/** The active language's id in config/locales.ts (its catalog folder). */
export const LOCALE_ID = resolved.id;
/** The active language's writing direction (`<html dir>`). */
export const DIRECTION = resolved.dir;

/**
 * Installs the active language's catalog (a lazy chunk; nothing for English). main.tsx awaits it before the first
 * render. A catalog installed before it (the dev `?pseudo` one) is kept. A failed load leaves English in place.
 */
export async function loadLocaleCatalog(): Promise<void> {
  if (LOCALE_ID === SOURCE_LOCALE || active !== english) return;
  const load = (CATALOG_LOADERS as Readonly<Record<string, () => Promise<unknown>>>)[LOCALE_ID];
  if (load === undefined) return;
  try {
    const catalog = await load();
    if (active === english) active = catalog;
  } catch {
    // Offline after a deploy, a blocked chunk: English rather than no app.
  }
}

/** Tests, and the dev/e2e `?pseudo` switch (src/dev/pseudo-locale.ts): swap the catalog. Returns a restore function. */
export function __setCatalogForTests(catalog: unknown): () => void {
  const previous = active;
  active = catalog;
  return () => {
    active = previous;
  };
}

/** Stable hash of the active catalog (part of render-cache keys for pipeline-injected strings). */
export function catalogHash(): string {
  const text = JSON.stringify(active);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

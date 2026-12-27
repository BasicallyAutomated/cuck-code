/**
 * Loads the brand module at runtime with a native dynamic `import()` of a computed URL.
 *
 * Why not a static import in vite.config.ts: that makes the brand file a config dependency, so every
 * edit restarts the dev server before any plugin hook runs (no HMR). Why the version query: Node caches
 * ES modules by URL, so `?brand-v=<n>` forces re-evaluation. A process-wide resolve hook propagates the
 * same query to the brand file's own relative imports (e.g. a split-out palette), so an edit anywhere in
 * the brand's local import graph is picked up — node_modules are never versioned.
 */
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BrandConfig } from '../../brand/types.ts';

const VERSION_PARAM = 'brand-v';

/** The directory holding saved design variants of a brand (`brand/variants/<name>.ts`). */
export const VARIANTS_DIR_NAME = 'variants';

/**
 * The brand's assets/ directory (art overrides, local fonts): the one beside the brand file, except for a saved
 * design variant (`<brand dir>/variants/<name>.ts`), which shares the main brand's `<brand dir>/assets/`.
 */
export function brandAssetsDir(brandFile: string): string {
  const dir = path.dirname(path.resolve(brandFile));
  return path.basename(dir) === VARIANTS_DIR_NAME ? path.join(path.dirname(dir), 'assets') : path.join(dir, 'assets');
}

/** The saved design variants of the brand in `brandFile`: its own folder for a variant, else `<brand dir>/variants`. */
export function variantsDir(brandFile: string): string {
  const dir = path.dirname(path.resolve(brandFile));
  return path.basename(dir) === VARIANTS_DIR_NAME ? dir : path.join(dir, VARIANTS_DIR_NAME);
}

let hooksInstalled = false;
let version = 0;

function installVersionPropagation(): void {
  // registerHooks is Node ≥ 22.15 / 23.5; without it only the brand file itself refreshes.
  if (hooksInstalled || typeof registerHooks !== 'function') return;
  hooksInstalled = true;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const result = nextResolve(specifier, context);
      const parent = context.parentURL;
      if (parent === undefined || !parent.includes(`${VERSION_PARAM}=`) || !result.url.startsWith('file:'))
        return result;
      if (result.url.includes('/node_modules/')) return result;
      const tag = new URL(parent).searchParams.get(VERSION_PARAM);
      if (tag === null) return result;
      const url = new URL(result.url);
      url.searchParams.set(VERSION_PARAM, tag);
      return { ...result, url: url.href };
    },
  });
}

/** Imports `brandFile` fresh and returns its `brand` export (or default export). */
export async function importBrand(brandFile: string): Promise<BrandConfig> {
  installVersionPropagation();
  version += 1;
  const url = `${pathToFileURL(brandFile).href}?${VERSION_PARAM}=${String(version)}`;
  const mod = (await import(url)) as { brand?: unknown; default?: unknown };
  const brand = mod.brand ?? mod.default;
  if (typeof brand !== 'object' || brand === null) {
    throw new Error(`[brand] ${brandFile} must export the brand object as \`export const brand = defineBrand({...})\``);
  }
  return brand as BrandConfig;
}

const IMPORT_RE = /(?:^|[\s;])(?:import|export)\s*(?:[^'";]*?\sfrom\s*)?['"](\.{1,2}\/[^'"]+)['"]/g;

/**
 * The brand file plus every local file it imports (transitively), for the dev-server watcher and
 * `addWatchFile`. A lexical scan is enough here: brand files are plain data with relative `.ts` imports.
 */
export function brandDependencies(brandFile: string): string[] {
  const seen = new Set<string>();
  const visit = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    let source: string;
    try {
      source = readFileSync(file, 'utf8');
    } catch {
      return;
    }
    for (const match of source.matchAll(IMPORT_RE)) {
      const specifier = match[1];
      if (specifier !== undefined) visit(path.resolve(path.dirname(file), specifier));
    }
  };
  visit(path.resolve(brandFile));
  return [...seen];
}

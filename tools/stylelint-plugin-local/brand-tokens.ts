/**
 * Loads the generated design-token names (the CSS custom properties the brand plugin emits) for known-token.
 *
 * The list comes from the brand generator itself — `tokenNames(brand)` in tools/vite-plugin-brand/tokens.ts —
 * applied to the active brand (`BRAND_FILE`, resolved like vite.config.ts does, else brand/brand.config.ts), so
 * lint and the shipped stylesheet can never disagree about which tokens exist.
 *
 * Loading is lazy (first var() reference that needs it) so the config loads without the generator, and it fails
 * closed: a missing/broken generator throws instead of letting unknown references pass.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isStringArray, REPO_ROOT } from './utils.ts';

export const DEFAULT_TOKENS_MODULE = 'tools/vite-plugin-brand/tokens.ts';
export const DEFAULT_BRAND_FILE = 'brand/brand.config.ts';

export interface TokenSource {
  /** Module exporting `tokenNames(brand): string[]`; repo-relative or absolute. */
  readonly tokensModule?: string | undefined;
  /** Brand file; defaults to `BRAND_FILE` (cwd-relative, like vite.config.ts) or brand/brand.config.ts. */
  readonly brandFile?: string | undefined;
}

const cache = new Map<string, Promise<ReadonlySet<string>>>();

/** `--x` form, whether the generator returns names with or without the leading dashes. */
export const normalizeTokenName = (name: string): string => (name.startsWith('--') ? name : `--${name}`);

export function resolveTokenSource(source: TokenSource = {}): { tokensModule: string; brandFile: string } {
  const envBrand = process.env['BRAND_FILE'];
  return {
    tokensModule: path.resolve(REPO_ROOT, source.tokensModule ?? DEFAULT_TOKENS_MODULE),
    brandFile:
      source.brandFile !== undefined
        ? path.resolve(REPO_ROOT, source.brandFile)
        : envBrand !== undefined && envBrand !== ''
          ? path.resolve(envBrand)
          : path.join(REPO_ROOT, DEFAULT_BRAND_FILE),
  };
}

async function load(tokensModule: string, brandFile: string): Promise<ReadonlySet<string>> {
  const generator: unknown = await import(pathToFileURL(tokensModule).href);
  const tokenNames = (generator as { tokenNames?: unknown }).tokenNames;
  if (typeof tokenNames !== 'function') throw new Error(`${tokensModule} does not export tokenNames(brand)`);

  const brandModule = (await import(pathToFileURL(brandFile).href)) as { brand?: unknown; default?: unknown };
  const brand = brandModule.brand ?? brandModule.default;
  if (brand === undefined) throw new Error(`${brandFile} exports neither \`brand\` nor a default export`);

  const names: unknown = (tokenNames as (brand: unknown) => unknown)(brand);
  if (!isStringArray(names) || names.length === 0) {
    throw new Error(`tokenNames(brand) from ${tokensModule} returned no token names`);
  }
  return new Set(names.map(normalizeTokenName));
}

/** The generated token names (with leading `--`); cached per (generator, brand) for the process. */
export function loadTokenNames(source: TokenSource = {}): Promise<ReadonlySet<string>> {
  const { tokensModule, brandFile } = resolveTokenSource(source);
  const key = `${tokensModule}\0${brandFile}`;
  let pending = cache.get(key);
  if (pending === undefined) {
    pending = load(tokensModule, brandFile).catch((cause: unknown) => {
      // Do not cache the failure: an editor/watch session should recover once the generator exists.
      cache.delete(key);
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new Error(
        `local/known-token: cannot load the generated token list (${path.relative(REPO_ROOT, tokensModule)} ` +
          `with brand ${path.relative(REPO_ROOT, brandFile)}): ${reason}. ` +
          'Refusing to pass var() references that cannot be verified.',
        { cause },
      );
    });
    cache.set(key, pending);
  }
  return pending;
}

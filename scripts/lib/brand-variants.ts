/**
 * Saved design variants: complete brand files in `brand/variants/<name>.ts` (same schema as the main brand,
 * usually the main brand spread with a few fields changed), and the one the dev server previews.
 *
 * `pnpm brand:use <name>` writes the name to `brand/.active-variant` (gitignored); the dev server (`pnpm dev`, the
 * LAN preview unit) reads it at start and restarts itself when it changes. Only the dev server reads it: builds,
 * tests, `brand:sync` and `brand:check` always use BRAND_FILE or brand/brand.config.ts, so a forgotten preview
 * can never ship. BRAND_FILE wins over the active variant.
 *
 * Node built-ins and pure modules only: vite.config.ts imports this module.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { VARIANT_NAME_RE } from '../../tools/vite-plugin-brand/config-source.ts';

export { VARIANT_NAME_RE };

/** Locations relative to a repository root (tests pass a temporary one). */
export function variantPaths(root: string) {
  return {
    dir: path.join(root, 'brand', 'variants'),
    active: path.join(root, 'brand', '.active-variant'),
    main: path.join(root, 'brand', 'brand.config.ts'),
  } as const;
}

/** Every saved variant's name (`brand/variants/<name>.ts`, tests excluded), sorted. */
export function variantNames(root: string): string[] {
  const { dir } = variantPaths(root);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.endsWith('.d.ts'))
    .map((file) => file.slice(0, -'.ts'.length))
    .filter((name) => VARIANT_NAME_RE.test(name))
    .sort();
}

export function variantFile(root: string, name: string): string {
  return path.join(variantPaths(root).dir, `${name}.ts`);
}

/** The active variant's name, or undefined (no file, an empty or malformed one). */
export function readActiveVariant(root: string): string | undefined {
  let text: string;
  try {
    text = readFileSync(variantPaths(root).active, 'utf8');
  } catch {
    return undefined;
  }
  const name = text.trim();
  return VARIANT_NAME_RE.test(name) ? name : undefined;
}

export interface DevBrand {
  /** Absolute path of the brand module to use. */
  readonly file: string;
  /** Set when the file is the active variant. */
  readonly variant?: string;
  /** Why the active variant was ignored (it names a variant that does not exist). */
  readonly warning?: string;
}

/**
 * The brand file vite.config.ts uses: BRAND_FILE when set (cwd-relative); else, for the dev server only
 * (`serve`, never Vitest's `test` mode or a build), the active variant; else the main brand.
 */
export function resolveDevBrand(options: {
  readonly root: string;
  readonly env: NodeJS.ProcessEnv;
  readonly command: 'serve' | 'build';
  readonly mode: string;
}): DevBrand {
  const fromEnv = options.env['BRAND_FILE'];
  if (fromEnv !== undefined && fromEnv !== '') return { file: path.resolve(fromEnv) };
  const main = variantPaths(options.root).main;
  if (options.command !== 'serve' || options.mode === 'test') return { file: main };
  const name = readActiveVariant(options.root);
  if (name === undefined) return { file: main };
  const file = variantFile(options.root, name);
  if (!existsSync(file)) {
    return {
      file: main,
      warning: `brand/.active-variant names "${name}", but brand/variants/${name}.ts does not exist; using the main brand (pnpm brand:use --reset clears it)`,
    };
  }
  return { file, variant: name };
}

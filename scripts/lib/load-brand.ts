/**
 * Loads the active brand the same way everything else does (Vite, lint plugins, tests): `BRAND_FILE`
 * (resolved against the working directory, like vite.config.ts) or the repo's brand/brand.config.ts.
 * The file is imported natively (Node strips the types), so it must stay erasable TypeScript.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateBrand, type BrandValidation } from '../../brand/brand.schema.ts';
import type { BrandConfig } from '../../brand/types.ts';
import { REPO_ROOT } from './paths.ts';

export const DEFAULT_BRAND_FILE = path.join(REPO_ROOT, 'brand', 'brand.config.ts');

/** Absolute path of the brand file: an explicit `--brand`, else BRAND_FILE, else the default. */
export function resolveBrandFile(explicit?: string, env: NodeJS.ProcessEnv = process.env): string {
  const chosen = explicit ?? env['BRAND_FILE'];
  return chosen !== undefined && chosen !== '' ? path.resolve(chosen) : DEFAULT_BRAND_FILE;
}

function looksLikeBrand(value: unknown): value is BrandConfig {
  return typeof value === 'object' && value !== null && 'app' in value && 'color' in value;
}

/** Imports the module and returns its `brand` export (or default export). Structural checks only. */
export async function importBrand(file: string): Promise<BrandConfig> {
  const mod = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
  const candidate = mod['brand'] ?? mod['default'];
  if (!looksLikeBrand(candidate)) {
    throw new Error(`${file} must export \`brand\` (or a default export) built with defineBrand()`);
  }
  return candidate;
}

export interface LoadedBrand {
  readonly brand: BrandConfig;
  readonly file: string;
  readonly validation: BrandValidation;
}

/** Imports and validates without side effects (tests, composition). */
export async function readBrand(explicitFile?: string): Promise<LoadedBrand> {
  const file = resolveBrandFile(explicitFile);
  const brand = await importBrand(file);
  return { brand, file, validation: validateBrand(brand) };
}

/**
 * CLI entry: returns the validated brand, printing warnings; prints errors and exits 1 when the brand is
 * invalid — every brand script refuses to generate or audit from a brand that would not build.
 */
export async function loadBrand(explicitFile?: string): Promise<LoadedBrand> {
  let loaded: LoadedBrand;
  try {
    loaded = await readBrand(explicitFile);
  } catch (error) {
    console.error(
      `brand: cannot load ${resolveBrandFile(explicitFile)}: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
  const shown = path.relative(process.cwd(), loaded.file) || loaded.file;
  for (const warning of loaded.validation.warnings) console.warn(`brand warning (${shown}): ${warning}`);
  if (loaded.validation.errors.length > 0) {
    console.error(`brand: ${shown} is invalid:`);
    for (const error of loaded.validation.errors) console.error(`  - ${error}`);
    process.exit(1);
  }
  return loaded;
}

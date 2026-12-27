/**
 * The brand, as the site reads it: the same brand file as the app (BRAND_FILE honoured, like every other
 * consumer), validated by the same schema, with its art and names.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { validateBrand } from '../../brand/brand.schema.ts';
import type { BrandConfig } from '../../brand/types.ts';
import { brandNames, type BrandNames } from '../../scripts/lib/brand-names.ts';
import { iconSvg, logoSvg } from '../../tools/vite-plugin-brand/assets.ts';
import { brandAssetsDir, importBrand } from '../../tools/vite-plugin-brand/load-brand.ts';

export const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

/** The brand file: BRAND_FILE, else brand/brand.config.ts. */
export function brandFile(env: NodeJS.ProcessEnv = process.env): string {
  const override = env['BRAND_FILE'];
  return override === undefined || override === ''
    ? path.join(REPO_ROOT, 'brand/brand.config.ts')
    : path.resolve(override);
}

export interface SiteBrand {
  readonly brand: BrandConfig;
  readonly file: string;
  readonly names: BrandNames;
  readonly icon: string;
  readonly logo: { readonly light: string; readonly dark: string };
}

export async function loadSiteBrand(file: string = brandFile()): Promise<SiteBrand> {
  const brand = await importBrand(file);
  const result = validateBrand(brand);
  if (result.errors.length > 0) {
    throw new Error(`[site] ${file} is invalid:\n${result.errors.map((error) => `  - ${error}`).join('\n')}`);
  }
  const assets = brandAssetsDir(file);
  const read = (relative: string): string => readFileSync(path.join(assets, relative), 'utf8');
  return {
    brand,
    file,
    names: brandNames(brand),
    icon: iconSvg(brand, read),
    logo: { light: logoSvg(brand, read, 'light'), dark: logoSvg(brand, read, 'dark') },
  };
}

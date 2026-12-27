/**
 * The brand the e2e build was made with. Resolves like vite.config.ts does: `BRAND_FILE` when set
 * (rebrand runs build with a fixture brand), otherwise the `#brand` package import. Specs assert
 * against this, never against literals.
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { brand as defaultBrand } from '#brand';
import type { BrandConfig } from '../../brand/types.ts';

const DEFAULT_BRAND_FILE = fileURLToPath(new URL('../../brand/brand.config.ts', import.meta.url));

/** The brand file the e2e build was made with (absolute). */
export const brandFile: string = process.env['BRAND_FILE']
  ? path.resolve(process.env['BRAND_FILE'])
  : DEFAULT_BRAND_FILE;

/** A rebrand run: the build carries another brand than the default one (`#brand` in Node). */
export const isRebrand: boolean = brandFile !== DEFAULT_BRAND_FILE;

export { defaultBrand, DEFAULT_BRAND_FILE };

async function loadBrand(): Promise<BrandConfig> {
  if (!isRebrand) return defaultBrand;
  const module = (await import(pathToFileURL(brandFile).href)) as { readonly brand?: BrandConfig };
  if (!module.brand) throw new Error(`BRAND_FILE ${brandFile} has no \`brand\` export`);
  return module.brand;
}

export const brand: BrandConfig = await loadBrand();

export type LayoutName = 'compact' | 'medium' | 'expanded';

/**
 * The `data-layout` theme-boot/LayoutController must set for a viewport width (breakpoints are min-widths, in px at
 * 16 px text) at a text scale (the root font size over 16 px: 2 at 200% text, where every breakpoint doubles).
 */
export function expectedLayout(viewportWidth: number, textScale = 1): LayoutName {
  const { medium, expanded } = brand.breakpoints;
  if (viewportWidth >= expanded * textScale) return 'expanded';
  return viewportWidth >= medium * textScale ? 'medium' : 'compact';
}

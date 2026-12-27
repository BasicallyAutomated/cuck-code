/**
 * The active icon family, from the host's brand (`installKitBrand`, adapters/brand.ts): under 'brand' a name with a brand glyph is drawn
 * from it; under 'base' no name is, so every icon comes from the base set.
 */
import { kitBrand } from '../adapters/brand.ts';
import type { IconName } from './names.ts';
import { BRAND_GLYPHS } from './registry.ts';

const FAMILIES = { brand: BRAND_GLYPHS, base: {} } as const satisfies Record<string, typeof BRAND_GLYPHS>;

/** The brand glyphs in use: empty when the brand chose the base set. */
export const ACTIVE_BRAND_GLYPHS: typeof BRAND_GLYPHS = FAMILIES[kitBrand().iconFamily];

/** Whether `Icon` draws this name with a brand glyph (for the gallery's contact sheet). */
export const isBrandGlyph = (name: IconName): boolean => ACTIVE_BRAND_GLYPHS[name] !== undefined;

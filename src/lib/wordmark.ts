/**
 * The wordmark's rules, from the brand (re-exported by brand/derive.ts, where scripts and tests read them; the app
 * reads them here, since src/ takes the brand only through '#brand'). Environment-neutral.
 */
import type { BrandWordmark, WordmarkEyeO } from '../../brand/types.ts';

/** The `wordmark.eyeO` choices (brand/types.ts › WordmarkEyeO), in the order the schema lists them. */
export const WORDMARK_EYE_O = ['large', 'always', 'never'] as const satisfies readonly WordmarkEyeO[];

/** Where the mark replaces the wordmark's O: the brand's choice, else on large appearances only. */
export function wordmarkEyeOOf(brand: { readonly wordmark?: BrandWordmark }): WordmarkEyeO {
  return brand.wordmark?.eyeO ?? 'large';
}

/** Whether a wordmark drawn at `appearance` shows the mark as its O. */
export function wordmarkShowsEye(brand: { readonly wordmark?: BrandWordmark }, appearance: 'large' | 'small'): boolean {
  const eyeO = wordmarkEyeOOf(brand);
  return eyeO === 'always' || (eyeO === 'large' && appearance === 'large');
}

/**
 * The wordmark's two words from the app name: the first word as written, the rest in capitals ('Acme Box' → 'Acme'
 * + 'BOX', as AutoHUB's 'Auto' + 'HUB'). A one-word name is all lead.
 */
export function wordmarkWordsOf(appName: string): { readonly lead: string; readonly tail: string } {
  const [lead = '', ...rest] = appName.trim().split(/\s+/);
  return { lead, tail: rest.join(' ').toUpperCase() };
}

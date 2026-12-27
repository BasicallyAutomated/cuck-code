/**
 * Sets `<html lang>` and `dir`, and installs the brand facts the UI kit needs (logo art, wordmark, icon family, scrollbar strategy), before the UI kit loads (src/main.tsx imports this first). `@cuckcode/ui` builds its
 * `Intl` formatters when its modules load and reads the document's language to do so (packages/ui/src/strings/locale.ts),
 * so the page's language has to be on the document by then; the catalog's own startup decision is the source.
 */
import { installKitBrand } from '@cuckcode/ui/internal/adapters/brand.ts';
import { brand } from '#brand';
import { wordmarkEyeOOf, wordmarkWordsOf } from '../lib/wordmark.ts';
import { logoDarkUrl, logoUrl } from 'virtual:brand-assets';
import { DIRECTION, LOCALE } from '../copy/index.ts';

document.documentElement.lang = LOCALE;
document.documentElement.dir = DIRECTION;

installKitBrand({
  logoUrl,
  logoDarkUrl,
  iconFamily: brand.icon.glyphs,
  scrollbarStrategy: brand.scrollbar.legacyStrategy,
  wordmark: { ...wordmarkWordsOf(brand.app.name), eyeO: wordmarkEyeOOf(brand) },
});

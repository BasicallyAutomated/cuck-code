/**
 * Wires the UI kit (`@cuckcode/ui`) for tests: the document's language (the kit's formatters read it when its
 * modules load) and a strings adapter over the English catalog. Import first in a setup file, before anything that
 * loads the kit. Reads `english.ts`, not `copy/index.ts`, for the reason the setup files give (module mocks).
 */
import { installKitBrand } from '@cuckcode/ui/internal/adapters/brand.ts';
import { reactRouterAdapter } from '../../src/app/kit-router.ts';
import { installRouterAdapter } from '@cuckcode/ui/internal/adapters/router.ts';
import { installEmojiNames } from '@cuckcode/chat-ui/internal/EmojiPicker/emoji-catalog.ts';
import { installStringsAdapter } from '@cuckcode/ui/internal/adapters/strings.ts';
import { brand } from '#brand';
import { logoDarkUrl, logoUrl } from 'virtual:brand-assets';
import { english } from '../../src/copy/english.ts';
import { wordmarkEyeOOf, wordmarkWordsOf } from '../../src/lib/wordmark.ts';

document.documentElement.lang = 'en';
installKitBrand({
  logoUrl: logoUrl,
  logoDarkUrl: logoDarkUrl,
  iconFamily: brand.icon.glyphs,
  scrollbarStrategy: brand.scrollbar.legacyStrategy,
  wordmark: { ...wordmarkWordsOf(brand.app.name), eyeO: wordmarkEyeOOf(brand) },
});

function lookup(path: string): string | undefined {
  let node: unknown = english;
  for (const part of path.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

installStringsAdapter({
  locale: 'en',
  direction: 'ltr',
  t: (namespace, key, params) => {
    const path = key === '' ? namespace : `${namespace}.${key}`;
    const text = lookup(path) ?? path;
    return text.replace(/\{(\w+)\}/g, (match, name: string) => {
      const value = params?.[name] ?? (name === 'appName' ? brand.app.name : undefined);
      return value === undefined ? match : String(value);
    });
  },
});

installRouterAdapter(reactRouterAdapter);
// English names; the app's per-language loader (src/copy/emoji.ts) reads config, which a test may mock.
installEmojiNames(() => import('../../src/copy/en/emoji.ts').then((module) => module.emoji));

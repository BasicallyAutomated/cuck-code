/**
 * The document's writing direction (`html[dir]`, which the app sets from the locale), followed live. UiProvider hands
 * it to Base UI's DirectionProvider, so every floating part's logical placement (`inline-start` / `inline-end`, the
 * overlay kit's `start` / `end`) and every arrow-key model mirror on a right-to-left page. CSS reads the same
 * attribute through `:dir()` and logical properties, so the two never disagree.
 */
import { useSyncExternalStore } from 'react';

export type TextDirection = 'ltr' | 'rtl';

const read = (): TextDirection => (document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr');

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['dir'] });
  return () => {
    observer.disconnect();
  };
}

export function useDocumentDirection(): TextDirection {
  return useSyncExternalStore(subscribe, read, () => 'ltr');
}

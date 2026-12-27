import type { CopyText } from '../strings/copy-text.ts';
import { announce, type Politeness } from './store.ts';

/**
 * Speaks a catalog message through the app's live regions (UiProvider renders them). Stable identity: safe in
 * effect dependency lists. Announce state changes, never streamed content.
 */
export function useAnnounce(): (message: CopyText, politeness?: Politeness) => void {
  return announce;
}

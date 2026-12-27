/**
 * What other apps shared to the installed web app (capability `reach.shareTarget`; docs/recipes/push-and-deep-links.md
 * › Share target), app side: the share page (./SharePage.tsx) reads it by the id the service worker put in its URL,
 * and a destination that takes it over (chat's composer, through `SHARED_PARAM`) reads it the same way, then forgets
 * it. The bytes stay in the platform's share inbox (src/platform/share-inbox.ts) until then.
 */
import { deleteShare, readShare, readShareFiles, type SharedItem } from '../../platform/share-inbox.ts';

export type { SharedItem } from '../../platform/share-inbox.ts';

/**
 * Search param handing a share to a destination tab (`/chat?shared=<id>`, `/chat/c-1?shared=<id>`): the tab reads it
 * with `readShared`, uses it (chat puts the text in the composer, never sends it) and calls `forgetShared`.
 */
export const SHARED_PARAM = 'shared';

/** The share, or null when it is gone (used, expired, never there). */
export const readShared = (id: string): Promise<SharedItem | null> => readShare(id);

/** The share's files, as Files. */
export const readSharedFiles = (item: SharedItem): Promise<File[]> => readShareFiles(item);

/** Drops the share once a destination used it. */
export const forgetShared = (id: string): Promise<void> => deleteShare(id);

/** The share as one piece of text for a composer or a document: the text, then the link on its own line. */
export function sharedText(item: Pick<SharedItem, 'title' | 'text' | 'url'>): string {
  const parts = [item.text.trim(), item.url.trim()].filter((part) => part !== '');
  if (parts.length === 0 && item.title.trim() !== '') return item.title.trim();
  // Apps often repeat the link inside the text: keep it once.
  if (parts.length === 2 && parts[0]?.includes(parts[1] ?? '') === true) return parts[0];
  return parts.join('\n\n');
}

/** A title for a document made from the share: its title, else the text's first line (short), else null. */
export function sharedTitle(item: Pick<SharedItem, 'title' | 'text' | 'url'>, max = 80): string | null {
  const first = [item.title, item.text, item.url].map((part) => part.trim().split('\n')[0]?.trim() ?? '').find(Boolean);
  if (first === undefined) return null;
  return first.length > max ? `${first.slice(0, max - 1)}…` : first;
}

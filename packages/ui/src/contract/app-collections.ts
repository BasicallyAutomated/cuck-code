import type { AppCollection, AppDocument } from './app-document.ts';

/** The collections of an app's document (none for a code app). */
export function collectionsOf(document: AppDocument): readonly AppCollection[] {
  return document.kind === 'blocks' ? (document.collections ?? []) : [];
}

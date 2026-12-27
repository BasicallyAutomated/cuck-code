/**
 * What other apps shared to the installed web app (capability `reach.shareTarget`), page side: the service worker's
 * share part keeps each share in the `SHARE_CACHE` cache (./service-worker/share-target.ts); the app reads it here by
 * the id in the share page's URL and deletes it once a destination used it. The only module of the page that touches
 * that cache. Ids are checked (`SHARE_ID`), so a crafted URL cannot reach another cache entry.
 */
import { SHARE_CACHE, SHARE_ID, shareFileUrl, shareMetaUrl, type SharedItem } from './service-worker/share-target.ts';

export type { SharedFileMeta, SharedItem } from './service-worker/share-target.ts';

/** The cache API used here (tests pass a fake). */
export type ShareCaches = Pick<CacheStorage, 'open' | 'has'>;

const liveCaches = (): ShareCaches | undefined => (typeof caches === 'undefined' ? undefined : caches);

async function openInbox(storage: ShareCaches | undefined): Promise<Cache | undefined> {
  if (storage === undefined || !(await storage.has(SHARE_CACHE))) return undefined;
  return storage.open(SHARE_CACHE);
}

const isSharedItem = (value: unknown): value is SharedItem =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as SharedItem).id === 'string' &&
  typeof (value as SharedItem).text === 'string' &&
  Array.isArray((value as SharedItem).files);

/** The share with this id, or null (unknown, expired, malformed). */
export async function readShare(
  id: string,
  storage: ShareCaches | undefined = liveCaches(),
): Promise<SharedItem | null> {
  if (!SHARE_ID.test(id)) return null;
  const cache = await openInbox(storage);
  const response = await cache?.match(shareMetaUrl(id));
  if (response === undefined) return null;
  const item: unknown = await response.json().catch(() => null);
  return isSharedItem(item) && item.id === id ? item : null;
}

/** The share's files, as Files (a missing one is left out). */
export async function readShareFiles(
  item: SharedItem,
  storage: ShareCaches | undefined = liveCaches(),
): Promise<File[]> {
  const cache = await openInbox(storage);
  if (cache === undefined) return [];
  const files = await Promise.all(
    item.files.map(async (meta, index) => {
      const response = await cache.match(shareFileUrl(item.id, index));
      if (response === undefined) return null;
      return new File([await response.blob()], meta.name, { type: meta.type });
    }),
  );
  return files.filter((file): file is File => file !== null);
}

/** Deletes the share (its text and files). */
export async function deleteShare(id: string, storage: ShareCaches | undefined = liveCaches()): Promise<void> {
  if (!SHARE_ID.test(id)) return;
  const cache = await openInbox(storage);
  if (cache === undefined) return;
  const prefix = shareMetaUrl(id).slice(0, -'meta'.length);
  const requests = await cache.keys();
  await Promise.all(
    requests
      .filter((request) => new URL(request.url).pathname.startsWith(prefix))
      .map((request) => cache.delete(request)),
  );
}

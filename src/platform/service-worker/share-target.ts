/**
 * The service worker's `shareTarget` part (capability `reach.shareTarget`): the installed web app is a share target
 * (the web manifest's `share_target`, tools/vite-plugin-brand), so the OS share sheet POSTs what the user shared
 * (title, text, url, files; multipart) to `SHARE_ACTION`. A static host cannot take a POST, so the worker answers it:
 * it keeps the share in the `SHARE_CACHE` cache (the text as one JSON entry, each file as its own) and redirects
 * (303) to the app's "Share to…" page with the share's id. The page reads it from there (src/platform/share-inbox.ts)
 * and deletes it once used. Shares older than a day are dropped whenever a new one arrives. Pure: the worker passes
 * its globals in.
 *
 * Bounds: at most `MAX_FILES` files and `MAX_BYTES` in all; the rest is left out and counted (`skipped`), so a huge
 * share never fills the origin's storage.
 */
import { ROUTE_SEGMENTS } from '../../app/route-paths.ts';

export const SHARE_ACTION = '/share-target';
export const SHARE_CACHE = 'app-share';
/** The share page (the app's `share` route). */
export const SHARE_PAGE = `/${ROUTE_SEGMENTS.share}`;
export const SHARE_ID_PARAM = 'id';
export const MAX_FILES = 10;
export const MAX_BYTES = 50 * 1024 * 1024;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_TEXT = 100_000;

/** One shared file as recorded (its bytes are a separate cache entry). */
export interface SharedFileMeta {
  readonly name: string;
  readonly type: string;
  readonly size: number;
}

/** What was shared, as the page reads it. */
export interface SharedItem {
  readonly id: string;
  /** Epoch milliseconds when it arrived. */
  readonly at: number;
  readonly title: string;
  readonly text: string;
  readonly url: string;
  readonly files: readonly SharedFileMeta[];
  /** Files left out by the bounds. */
  readonly skipped: number;
}

/** A share id: what the worker makes (a UUID) and the only thing the page accepts. */
export const SHARE_ID = /^[a-f0-9-]{8,64}$/;

export const shareMetaUrl = (id: string): string => `/__share/${id}/meta`;
export const shareFileUrl = (id: string, index: number): string => `/__share/${id}/file/${String(index)}`;

/** Whether a request is a share arriving (the only POST the worker answers). */
export function isShareRequest(request: { readonly method: string; readonly url: string }, origin: string): boolean {
  if (request.method !== 'POST') return false;
  const url = new URL(request.url);
  return url.origin === origin && url.pathname === SHARE_ACTION;
}

export interface ShareScope {
  readonly origin: string;
  readonly caches: Pick<CacheStorage, 'open'>;
  newId(): string;
  now(): number;
}

const field = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === 'string' ? value.slice(0, MAX_TEXT) : '';
};

/** Drops shares older than a day (their meta and files). */
async function dropStale(cache: Cache, now: number): Promise<void> {
  const requests = await cache.keys();
  const metas = requests.filter((request) => request.url.endsWith('/meta'));
  for (const request of metas) {
    const item = (await (await cache.match(request))?.json()) as SharedItem | undefined;
    if (item !== undefined && now - item.at <= MAX_AGE_MS) continue;
    const prefix = request.url.slice(0, -'meta'.length);
    await Promise.all(requests.filter((each) => each.url.startsWith(prefix)).map((each) => cache.delete(each)));
  }
}

/** Keeps the share and answers the redirect to the share page. */
export async function receiveShare(scope: ShareScope, request: Request): Promise<Response> {
  const form = await request.formData();
  const id = scope.newId();
  const cache = await scope.caches.open(SHARE_CACHE);
  await dropStale(cache, scope.now());
  const files: SharedFileMeta[] = [];
  let bytes = 0;
  let skipped = 0;
  for (const value of form.getAll('files')) {
    if (typeof value === 'string') continue;
    if (files.length >= MAX_FILES || bytes + value.size > MAX_BYTES) {
      skipped += 1;
      continue;
    }
    bytes += value.size;
    await cache.put(
      new URL(shareFileUrl(id, files.length), scope.origin).href,
      new Response(value, { headers: { 'content-type': value.type || 'application/octet-stream' } }),
    );
    files.push({ name: value.name, type: value.type, size: value.size });
  }
  const item: SharedItem = {
    id,
    at: scope.now(),
    title: field(form, 'title'),
    text: field(form, 'text'),
    url: field(form, 'url'),
    files,
    skipped,
  };
  await cache.put(
    new URL(shareMetaUrl(id), scope.origin).href,
    new Response(JSON.stringify(item), { headers: { 'content-type': 'application/json' } }),
  );
  return Response.redirect(new URL(`${SHARE_PAGE}?${SHARE_ID_PARAM}=${id}`, scope.origin).href, 303);
}

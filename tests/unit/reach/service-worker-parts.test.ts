/**
 * The service worker's reach part (src/platform/service-worker): a share POST is kept (bounded) and answered with a
 * redirect to the share page. (The push part went with the push group, L.11.)
 */
import { describe, expect, it, vi } from 'vitest';
import {
  isShareRequest,
  MAX_FILES,
  receiveShare,
  SHARE_CACHE,
  shareMetaUrl,
  type SharedItem,
} from '../../../src/platform/service-worker/share-target.ts';

const ORIGIN = 'https://app.example.com';

/** A Cache over a Map (what the share part uses of it). */
function memoryCaches() {
  const entries = new Map<string, Response>();
  const cache = {
    put: (request: string, response: Response) => {
      entries.set(request, response);
      return Promise.resolve();
    },
    match: (request: Request | string) =>
      Promise.resolve(entries.get(typeof request === 'string' ? request : request.url)?.clone()),
    keys: () => Promise.resolve([...entries.keys()].map((url) => new Request(url))),
    delete: (request: Request) => Promise.resolve(entries.delete(request.url)),
  };
  return { entries, caches: { open: vi.fn(() => Promise.resolve(cache as unknown as Cache)) } };
}

describe('the share target', () => {
  it('only a POST to the share action of this origin is a share', () => {
    expect(isShareRequest({ method: 'POST', url: `${ORIGIN}/share-target` }, ORIGIN)).toBe(true);
    expect(isShareRequest({ method: 'GET', url: `${ORIGIN}/share-target` }, ORIGIN)).toBe(false);
    expect(isShareRequest({ method: 'POST', url: 'https://evil.example/share-target' }, ORIGIN)).toBe(false);
  });

  it('keeps the text and up to the limit of files, counts the rest, and redirects to the share page', async () => {
    const { entries, caches } = memoryCaches();
    // The form as the worker reads it (jsdom's File and the runtime's FormData do not mix: a stand-in).
    const files = Array.from({ length: MAX_FILES + 2 }, (_, index) => ({
      name: `f${String(index)}.txt`,
      type: 'text/plain',
      size: 1,
    }));
    const fields: Readonly<Record<string, string>> = {
      title: 'Timetable',
      text: 'The 8:15 leaves at 8:05',
      url: 'https://example.com/t',
    };
    const form = { get: (name: string) => fields[name] ?? null, getAll: () => files };
    const request = { formData: () => Promise.resolve(form) } as unknown as Request;
    const response = await receiveShare({ origin: ORIGIN, caches, newId: () => 'abcdef12', now: () => 1_000 }, request);
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(`${ORIGIN}/share?id=abcdef12`);
    expect(caches.open).toHaveBeenCalledWith(SHARE_CACHE);
    const meta = (await entries.get(new URL(shareMetaUrl('abcdef12'), ORIGIN).href)?.json()) as SharedItem;
    expect(meta).toMatchObject({ title: 'Timetable', text: 'The 8:15 leaves at 8:05', skipped: 2 });
    expect(meta.files).toHaveLength(MAX_FILES);
  });
});

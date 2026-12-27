/**
 * `Platform.lanPage` (src/platform/lan-page.ts): present only on the page the engine's gateway marks; it posts the
 * change as JSON to the page's own origin with its cookie, and turns the gateway's refusals into their codes
 * (negative control: the same document without the marker has no `lanPage`).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ENGINE_PAGE_META, ENGINE_PAGE_PASSWORD_PATH } from '../../../src/api/worker/local-engine.ts';
import { createLanPage } from '../../../src/platform/lan-page.ts';

const marked = { querySelector: (selector: string) => (selector.includes(ENGINE_PAGE_META) ? ({} as Element) : null) };
const unmarked = { querySelector: () => null };
const CHANGE = { current: 'the-old-password', password: 'a-new-password', confirm: 'a-new-password' };

afterEach(() => {
  vi.unstubAllGlobals();
});

const answering = (status: number, body: unknown) => {
  const fetchMock = vi.fn(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

describe('Platform.lanPage', () => {
  it('exists only on the page the engine serves', () => {
    expect(createLanPage(unmarked)).toBeUndefined();
    expect(createLanPage(marked)).toBeDefined();
  });

  it('posts the change as JSON to the page’s own origin, with its cookie', async () => {
    const fetchMock = answering(200, { changed: true, signedOut: 3 });
    await expect(createLanPage(marked)?.changePassword(CHANGE)).resolves.toEqual({ signedOut: 3 });
    expect(fetchMock).toHaveBeenCalledWith(ENGINE_PAGE_PASSWORD_PATH, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(CHANGE),
    });
  });

  it('rejects with the gateway’s refusal, and `failed` for anything else', async () => {
    answering(401, { error: 'wrong-password' });
    await expect(createLanPage(marked)?.changePassword(CHANGE)).rejects.toThrow('wrong-password');
    answering(429, { error: 'locked' });
    await expect(createLanPage(marked)?.changePassword(CHANGE)).rejects.toThrow('locked');
    answering(502, { error: 'something-else' });
    await expect(createLanPage(marked)?.changePassword(CHANGE)).rejects.toThrow('failed');
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('offline'))),
    );
    await expect(createLanPage(marked)?.changePassword(CHANGE)).rejects.toThrow('failed');
  });
});

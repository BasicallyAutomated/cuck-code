/**
 * L.10: the engine's holder changes (another launcher's engine takes over), so its port and token change. The
 * HttpBackend asks where it is now after one 401 or a lost connection and resumes at the new address.
 */
import { describe, expect, it } from 'vitest';
import { HttpBackend } from '../../../src/api/worker/http-backend.ts';
import { withClient } from './backend-client.ts';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const unauthorized = () =>
  json({ error: { code: 'unauthorized', message: 'wrong token', retryable: false, requestId: 'r-1' } }, 401);

const OLD = { baseUrl: 'http://127.0.0.1:41000', token: 'a'.repeat(64) };
const NEW = { baseUrl: 'http://127.0.0.1:42000', token: 'b'.repeat(64) };

/** A stand-in engine pair: the old address refuses every token but its own, and answers nothing once gone. */
function setup(options: { reask: boolean; oldGone: boolean }) {
  let current = OLD;
  let asked = 0;
  const seen: { url: string; auth: string | null }[] = [];
  const backend = new HttpBackend({
    baseUrl: OLD.baseUrl,
    bearer: OLD.token,
    fetch: (url, init) => {
      const auth = new Headers(init.headers).get('authorization');
      seen.push({ url: url.origin, auth });
      if (url.origin === current.baseUrl) {
        return Promise.resolve(auth === `Bearer ${current.token}` ? json({ projects: [] }) : unauthorized());
      }
      return options.oldGone ? Promise.reject(new TypeError('connect ECONNREFUSED')) : Promise.resolve(unauthorized());
    },
    ...(options.reask
      ? {
          reacquire: () => {
            asked += 1;
            return Promise.resolve({ baseUrl: current.baseUrl, bearer: current.token });
          },
        }
      : {}),
  });
  return {
    backend: withClient(backend),
    seen,
    restart: () => {
      current = NEW;
    },
    asked: () => asked,
  };
}

describe('engine restart', () => {
  it('resumes after one 401 at the new port with the new token', async () => {
    const t = setup({ reask: true, oldGone: false });
    t.restart();
    await expect(t.backend.listScratchProjects()).resolves.toEqual({ projects: [] });
    expect(t.asked()).toBe(1);
    expect(t.seen.map((s) => s.url)).toEqual([OLD.baseUrl, NEW.baseUrl]);
    expect(t.seen[1]?.auth).toBe(`Bearer ${NEW.token}`);
  });

  it('resumes when the old engine is gone (connection refused)', async () => {
    const t = setup({ reask: true, oldGone: true });
    t.restart();
    await expect(t.backend.listScratchProjects()).resolves.toEqual({ projects: [] });
    expect(t.asked()).toBe(1);
    expect(t.seen.at(-1)).toEqual({ url: NEW.baseUrl, auth: `Bearer ${NEW.token}` });
    // Later requests go straight to the new engine: no second ask.
    await expect(t.backend.listScratchProjects()).resolves.toEqual({ projects: [] });
    expect(t.asked()).toBe(1);
  });

  it('negative control: without the re-ask it stays failed at the old address', async () => {
    const t = setup({ reask: false, oldGone: false });
    t.restart();
    await expect(t.backend.listScratchProjects()).rejects.toMatchObject({ body: { code: 'unauthorized' } });
    expect(t.seen.every((s) => s.url === OLD.baseUrl)).toBe(true);
  });
});

describe('the window’s press key (hub API 2.3)', () => {
  it('is sent beside the bearer, follows a retarget, and is dropped when the new engine gives none', async () => {
    const press = 'c'.repeat(64);
    const seen: (string | null)[] = [];
    const backend = new HttpBackend({
      baseUrl: OLD.baseUrl,
      bearer: OLD.token,
      press,
      fetch: (_url, init) => {
        seen.push(new Headers(init.headers).get('x-cuck-person-press'));
        return Promise.resolve(json({ projects: [] }));
      },
    });
    const client = withClient(backend);
    await client.listScratchProjects();
    backend.retarget({ baseUrl: NEW.baseUrl, bearer: NEW.token });
    await client.listScratchProjects();
    expect(seen).toEqual([press, null]);
  });
});

describe('the hub page’s CSRF token going stale (2026-11-26)', () => {
  const HUB = 'https://hub.example/api/plugins/cuck';
  const csrfRefusal = () => json({ error: 'Forbidden', message: 'CSRF token mismatch. Refresh the page.' }, 403);
  const appRefusal = () =>
    json({ error: { code: 'forbidden', message: 'not yours', retryable: false, requestId: 'r-2' } }, 403);

  function hubSetup(options: { readonly refusal: () => Response; readonly headers: boolean }) {
    let cookie = 'old';
    let asked = 0;
    const sent: (string | null)[] = [];
    const backend = new HttpBackend({
      baseUrl: HUB,
      bearer: null,
      ...(options.headers ? { extraHeaders: { 'x-csrf-token': 'old' } } : {}),
      fetch: (_url, init) => {
        const token = new Headers(init.headers).get('x-csrf-token');
        sent.push(token);
        return Promise.resolve(token === cookie ? json({ projects: [] }) : options.refusal());
      },
      reacquire: () => {
        asked += 1;
        return Promise.resolve({ baseUrl: HUB, bearer: null, extraHeaders: { 'x-csrf-token': cookie }, renewed: true });
      },
    });
    return {
      client: withClient(backend),
      sent,
      asked: () => asked,
      rotate: () => {
        cookie = 'new';
      },
    };
  }

  it('asks the page again and sends the request once more with the token the cookie holds now', async () => {
    const t = hubSetup({ refusal: csrfRefusal, headers: true });
    t.rotate();
    await expect(t.client.listScratchProjects()).resolves.toEqual({ projects: [] });
    expect(t.asked()).toBe(1);
    expect(t.sent).toEqual(['old', 'new']);
  });

  it('negative control: the app’s own 403 is not retried (it is a real refusal)', async () => {
    const t = hubSetup({ refusal: appRefusal, headers: true });
    t.rotate();
    await expect(t.client.listScratchProjects()).rejects.toMatchObject({ body: { code: 'forbidden' } });
    expect(t.asked()).toBe(0);
    expect(t.sent).toEqual(['old']);
  });

  it('negative control: a backend that sends no hub headers never treats a 403 as a stale token', async () => {
    const t = hubSetup({ refusal: csrfRefusal, headers: false });
    t.rotate();
    await expect(t.client.listScratchProjects()).rejects.toBeDefined();
    expect(t.asked()).toBe(0);
  });
});

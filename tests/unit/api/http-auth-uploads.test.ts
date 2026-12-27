/**
 * HttpBackend's credential and upload transports. L.13, the local model: the engine's launch token is the bearer of
 * every request (anonymous ones too), or there is none at all (the LAN page: its cookie); there is no sign-in, no
 * refresh and no token pair, so a 401 stands unless the engine moved (`reacquire`), and `/v1/auth/refresh` is never
 * called. The client gets a Session only. Uploads go create → chunks → complete with progress, cancel and errors as
 * outcomes.
 */
import { describe, expect, it } from 'vitest';
import type { ApiEvent, UploadProgress } from '../../../src/api/contract/index.ts';
import { HttpBackend, type EngineTarget } from '../../../src/api/worker/http-backend.ts';
import { UNREADABLE_FILE } from '../../../src/api/errors.ts';
import { MOCK_SESSION } from '../../../src/mocks/auth.mock.ts';
import { withClient } from './backend-client.ts';

const BASE = 'https://api.example.test';
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const unauthorized = () =>
  json({ error: { code: 'unauthorized', message: 'refused', retryable: false, requestId: 'r-401' } }, 401);
const ctx = () => ({ signal: new AbortController().signal });

const FAR = '2099-01-01T00:00:00.000Z';
const LAUNCH = 'a'.repeat(64);
interface Call {
  readonly url: URL;
  readonly init: RequestInit;
}

/** `bearer`: the engine's launch token (null: none, a LAN page's cookie carries it). */
function setup(
  responder: (call: Call) => Response | Promise<Response>,
  bearer: string | null = null,
  reacquire?: () => Promise<EngineTarget | null>,
) {
  const calls: Call[] = [];
  const events: ApiEvent[] = [];
  const backend = withClient(
    new HttpBackend({
      baseUrl: BASE,
      events: (event) => events.push(event),
      bearer,
      ...(reacquire === undefined ? {} : { reacquire }),
      fetch: (url, init) => {
        calls.push({ url, init });
        return Promise.resolve(responder({ url, init }));
      },
    }),
  );
  const auth = (call: Call | undefined) => new Headers(call?.init.headers).get('authorization');
  return { backend, calls, events, auth };
}

describe('the launch token (L.13: no sign-in, no refresh)', () => {
  it('every request carries the launch token, anonymous ones too, and the client gets the Session only', async () => {
    const t = setup(() => json(MOCK_SESSION), LAUNCH);
    expect(await t.backend.getSession()).toEqual(MOCK_SESSION);
    expect(t.auth(t.calls[0])).toBe(`Bearer ${LAUNCH}`);
    await t.backend.getServiceStatus({ platform: 'web', version: '1.0.0' }).catch(() => undefined);
    expect(t.calls[1]?.url.pathname).toBe('/v1/status');
    expect(t.auth(t.calls[1])).toBe(`Bearer ${LAUNCH}`);
  });

  it('no bearer (the LAN page: its cookie): the session is still asked for, with no Authorization header', async () => {
    const t = setup(() => json(MOCK_SESSION));
    expect(await t.backend.getSession()).toEqual(MOCK_SESSION);
    expect(t.calls).toHaveLength(1);
    expect(t.auth(t.calls[0])).toBeNull();
  });

  it('a 401 stands: no refresh is called, no session event, and the session reads as none', async () => {
    const t = setup(() => unauthorized(), LAUNCH);
    await expect(t.backend.getSettings(ctx())).rejects.toMatchObject({ body: { code: 'unauthorized' } });
    expect(await t.backend.getSession()).toBeNull();
    expect(t.calls.map((call) => call.url.pathname)).toEqual(['/v1/settings', '/v1/auth/session']);
    expect(t.calls.some((call) => call.url.pathname === '/v1/auth/refresh')).toBe(false);
    expect(t.events.filter((event) => event.type === 'session.changed')).toHaveLength(0);
  });

  it('a 401 from a replaced engine: asked once for all concurrent callers, then each request is sent again', async () => {
    const NEW = 'b'.repeat(64);
    let asked = 0;
    const t = setup(
      ({ init }) =>
        new Headers(init.headers).get('authorization') === `Bearer ${NEW}` ? json(MOCK_SESSION) : unauthorized(),
      LAUNCH,
      () => {
        asked += 1;
        return Promise.resolve({ baseUrl: BASE, bearer: NEW });
      },
    );
    const answers = await Promise.all([t.backend.getSession(), t.backend.getSession(), t.backend.getSession()]);
    expect(answers).toEqual([MOCK_SESSION, MOCK_SESSION, MOCK_SESSION]);
    expect(asked).toBe(1);
    expect(t.calls.some((call) => call.url.pathname === '/v1/auth/refresh')).toBe(false);
  });

  it('the same engine answered again: the 401 stands (a wrong token never gets better by retrying it)', async () => {
    const t = setup(
      () => unauthorized(),
      LAUNCH,
      () => Promise.resolve({ baseUrl: BASE, bearer: LAUNCH }),
    );
    await expect(t.backend.getSettings(ctx())).rejects.toMatchObject({ body: { code: 'unauthorized' } });
    expect(t.calls).toHaveLength(1);
  });
});

describe('uploads', () => {
  const file = new Blob([new Uint8Array(10)], { type: 'image/png' });
  const attachment = {
    id: 'att-1',
    name: 'pic.png',
    mimeType: 'image/png',
    sizeBytes: 10,
    url: 'https://files.example.test/att-1',
    createdAt: FAR,
  };

  it('creates, sends chunks in order with progress, completes', async () => {
    const t = setup(({ url }) => {
      if (url.pathname === '/v1/uploads') return json({ uploadId: 'up-1', chunkSizeBytes: 4 });
      if (url.pathname.startsWith('/v1/uploads/up-1/chunks/')) return new Response(null, { status: 204 });
      return json(attachment);
    });
    const progress: UploadProgress[] = [];
    const outcome = await t.backend.startUpload(
      { uploadId: 'local-1', file, name: 'pic.png', mimeType: 'image/png' },
      { ...ctx(), onProgress: (p) => progress.push(p) },
    );
    expect(outcome).toEqual({ kind: 'completed', attachment });
    expect(t.calls.map((call) => `${String(call.init.method)} ${call.url.pathname}`)).toEqual([
      'POST /v1/uploads',
      'PUT /v1/uploads/up-1/chunks/0',
      'PUT /v1/uploads/up-1/chunks/1',
      'PUT /v1/uploads/up-1/chunks/2',
      'POST /v1/uploads/up-1/complete',
    ]);
    expect(new Headers(t.calls[1]?.init.headers).get('content-type')).toBe('application/octet-stream');
    expect(progress.map((p) => p.loadedBytes)).toEqual([4, 8, 10]);
    expect(progress.every((p) => p.uploadId === 'local-1' && p.totalBytes === 10)).toBe(true);
  });

  it('a chunk told to slow down (429) waits and is sent again; the upload completes', async () => {
    // 2026-12-11: a big upload met the
    // request limit and failed at the first refused chunk.
    let refused = 0;
    const t = setup(({ url }) => {
      if (url.pathname === '/v1/uploads') return json({ uploadId: 'up-1', chunkSizeBytes: 4 });
      if (url.pathname === '/v1/uploads/up-1/chunks/1' && refused < 2) {
        refused += 1;
        return json(
          { error: { code: 'rate_limited', message: 'slow down', retryable: true, requestId: 'r', retryAfterMs: 5 } },
          429,
        );
      }
      if (url.pathname.startsWith('/v1/uploads/up-1/chunks/')) return new Response(null, { status: 204 });
      return json(attachment);
    });
    const outcome = await t.backend.startUpload(
      { uploadId: 'local-3', file, name: 'pic.png', mimeType: 'image/png' },
      { ...ctx(), onProgress: () => undefined },
    );
    expect(outcome).toEqual({ kind: 'completed', attachment });
    expect(t.calls.filter((call) => call.url.pathname === '/v1/uploads/up-1/chunks/1')).toHaveLength(3);
  });

  // 2026-12-11 (, Sample.zip): the upload was made and its first
  // chunk never reached the server; the browser's fetch failed and the upload ended at once.
  it('a chunk whose send fails in the browser ("Failed to fetch") is sent again; the upload completes', async () => {
    let dropped = 0;
    const t = setup(({ url }) => {
      if (url.pathname === '/v1/uploads') return json({ uploadId: 'up-1', chunkSizeBytes: 4 });
      if (url.pathname === '/v1/uploads/up-1/chunks/0' && dropped < 2) {
        dropped += 1;
        throw new TypeError('Failed to fetch');
      }
      if (url.pathname.startsWith('/v1/uploads/up-1/chunks/')) return new Response(null, { status: 204 });
      return json(attachment);
    });
    const outcome = await t.backend.startUpload(
      { uploadId: 'local-4', file, name: 'pic.png', mimeType: 'image/png' },
      { ...ctx(), onProgress: () => undefined },
    );
    expect(outcome).toEqual({ kind: 'completed', attachment });
    expect(t.calls.filter((call) => call.url.pathname === '/v1/uploads/up-1/chunks/0')).toHaveLength(3);
  });

  it('a file the browser cannot read is said so (UNREADABLE_FILE), and no chunk is sent', async () => {
    // A picked file that changed or moved since (or sits in a cloud folder not on this computer): reading it fails.
    const broken = {
      size: 10,
      type: 'application/zip',
      slice: () => ({
        size: 4,
        arrayBuffer: () => Promise.reject(new DOMException('The file changed.', 'NotReadableError')),
      }),
    } as unknown as Blob;
    const t = setup(({ url }) => {
      if (url.pathname === '/v1/uploads') return json({ uploadId: 'up-1', chunkSizeBytes: 4 });
      return new Response(null, { status: 204 });
    });
    const outcome = await t.backend.startUpload(
      { uploadId: 'local-5', file: broken, name: 'Sample.zip', mimeType: 'application/zip' },
      { ...ctx(), onProgress: () => undefined },
    );
    expect(outcome).toMatchObject({ kind: 'error', error: { message: UNREADABLE_FILE, retryable: false } });
    expect(t.calls.some((call) => call.url.pathname.includes('/chunks/'))).toBe(false);
  });

  it('a refused upload is an error outcome, never a rejection', async () => {
    const t = setup(() =>
      json({ error: { code: 'validation', message: 'too big', retryable: false, requestId: 'r' } }, 422),
    );
    const outcome = await t.backend.startUpload(
      { uploadId: 'local-2', file, name: 'pic.png', mimeType: 'image/png' },
      { ...ctx(), onProgress: () => undefined },
    );
    expect(outcome).toMatchObject({ kind: 'error', error: { code: 'validation' } });
  });

  it('cancel aborts the chunk in flight, tells the server, and resolves cancelled', async () => {
    let release: (() => void) | undefined;
    const t = setup(({ url, init }) => {
      if (url.pathname === '/v1/uploads') return json({ uploadId: 'up-3', chunkSizeBytes: 4 });
      if (init.method === 'DELETE') return new Response(null, { status: 204 });
      return new Promise<Response>((resolve, reject) => {
        release = () => {
          resolve(new Response(null, { status: 204 }));
        };
        init.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    });
    const running = t.backend.startUpload(
      { uploadId: 'local-3', file, name: 'pic.png', mimeType: 'image/png' },
      { ...ctx(), onProgress: () => undefined },
    );
    await expect.poll(() => release).toBeDefined();
    await t.backend.cancelUpload('local-3');
    expect(await running).toEqual({ kind: 'cancelled' });
    expect(t.calls.at(-1)?.init.method).toBe('DELETE');
    expect(t.calls.at(-1)?.url.pathname).toBe('/v1/uploads/up-3');
  });
});

/**
 * The LAN page's control routes (A1.20) on the local-mode engine: only the desktop app (loopback peer, launch token)
 * may read or change them, off is the default, and turning it on needs a password or an explicit skip.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';

const TOKEN = 'launch-token-launch-token-launch-token';

describe('lan control routes (sqlite, local mode)', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN, LAN_PORT: '0', LAN_BIND: '127.0.0.1' });
  });
  afterAll(async () => t.close());

  const call = (
    method: 'GET' | 'PUT',
    options: { token?: string | null; host?: string; remoteAddress?: string; body?: unknown } = {},
  ) =>
    t.built.app.inject({
      method,
      url: '/v1/lan',
      remoteAddress: options.remoteAddress ?? '127.0.0.1',
      headers: {
        host: options.host ?? 'localhost:1',
        ...(options.token === null ? {} : { authorization: `Bearer ${options.token ?? TOKEN}` }),
      },
      ...(options.body === undefined ? {} : { payload: options.body as Record<string, unknown> }),
    });

  it('is off by default', async () => {
    const res = await call('GET');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ enabled: false, running: false, passwordSet: false, url: null, problem: null });
    expect(res.json()).toMatchObject({ previewUrl: null, warnings: [] });
  });

  it('answers only the desktop: no token, a wrong token, a foreign Host or a network peer is refused', async () => {
    expect((await call('GET', { token: null })).statusCode).toBe(401);
    expect((await call('GET', { token: 'x'.repeat(40) })).statusCode).toBe(401);
    expect((await call('GET', { host: 'evil.example' })).statusCode).toBe(401);
    // Right token, but from another machine (a phone that somehow held it): still refused.
    expect((await call('GET', { remoteAddress: '10.1.2.50' })).statusCode).toBe(401);
    expect((await call('PUT', { remoteAddress: '10.1.2.50', body: { enabled: false } })).statusCode).toBe(401);
  });

  it('refuses to turn on without a password or an explicit skip, and rejects a short one', async () => {
    const none = await call('PUT', { body: { enabled: true } });
    expect(none.statusCode).toBe(400);
    expect(none.json()).toMatchObject({ error: 'password-required' });
    const short = await call('PUT', { body: { enabled: true, password: 'short' } });
    expect(short.json()).toMatchObject({ error: 'password-length' });
    expect((await call('PUT', { body: { enabled: 'yes' } })).statusCode).toBe(400);
    expect((await call('PUT', { body: { surprise: 1 } })).statusCode).toBe(400);
    expect((await call('GET')).json()).toMatchObject({ enabled: false });
  });

  it('saves the choice and only a hash of the password beside the database', async () => {
    const res = await call('PUT', { body: { enabled: true, password: 'a-good-password' } });
    expect(res.statusCode).toBe(200);
    // The test app never listens, so there is no engine address yet: it says why it is not serving.
    expect(res.json()).toMatchObject({
      enabled: true,
      running: false,
      passwordSet: true,
      problem: 'engine-unavailable',
    });
    const file = join(dirname(t.config.DATABASE_URL.slice('sqlite:'.length)), 'lan.json');
    expect(existsSync(file)).toBe(true);
    const raw = readFileSync(file, 'utf8');
    expect(raw).toContain('scrypt$');
    expect(raw).not.toContain('a-good-password');
    expect((await call('PUT', { body: { enabled: false } })).json()).toMatchObject({ enabled: false });
  });
});

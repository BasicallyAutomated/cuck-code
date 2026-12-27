/**
 * The organisation a window chose (`x-cuck-account`, accounts phase 2e) crosses the browser's preflight: the desktop
 * window's page (another origin than the engine on 127.0.0.1) sends it with every request, so the engine's CORS and
 * the server relay (a window linked to a server) must allow it, or every request of a window that chose an
 * organisation would be refused before it is sent. The headers allowed before stay allowed.
 */
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { createRelay, type Relay } from '../remote/relay.ts';
import { registerCors } from './cors.ts';

const WEBVIEW = 'tauri://localhost';
const allowed = (value: string | null | undefined): readonly string[] =>
  (value ?? '').split(',').map((header) => header.trim());

let relay: Relay | undefined;
afterEach(async () => {
  await relay?.close();
  relay = undefined;
});

describe('the chosen organisation through the preflight', () => {
  it('the engine allows x-cuck-account beside its other headers', async () => {
    const app = Fastify();
    registerCors(app, [WEBVIEW]);
    app.get('/v1/organizations/mine', () => ({ organizations: [], currentId: null }));
    const preflight = await app.inject({
      method: 'OPTIONS',
      url: '/v1/organizations/mine',
      headers: { origin: WEBVIEW, 'access-control-request-method': 'GET' },
    });
    expect(preflight.statusCode).toBe(204);
    expect(allowed(preflight.headers['access-control-allow-headers'] as string)).toEqual(
      expect.arrayContaining(['authorization', 'content-type', 'x-cuck-person-press', 'x-cuck-account']),
    );
    await app.close();
  });

  it('the server relay allows it too', async () => {
    relay = createRelay({
      serverUrl: 'https://127.0.0.1:9',
      pin: 'a'.repeat(64),
      token: 'b'.repeat(64),
      webviewOrigins: [WEBVIEW],
      session: () => null,
      forgetSession: () => undefined,
      onState: () => undefined,
    });
    const port = await relay.listen(0);
    const preflight = await fetch(`http://127.0.0.1:${String(port)}/v1/organizations/mine`, {
      method: 'OPTIONS',
      headers: { origin: WEBVIEW, 'access-control-request-method': 'GET' },
    });
    expect(preflight.status).toBe(204);
    expect(allowed(preflight.headers.get('access-control-allow-headers'))).toEqual(
      expect.arrayContaining(['authorization', 'content-type', 'x-cuck-account']),
    );
  });
});

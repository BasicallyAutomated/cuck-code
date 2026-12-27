/**
 * Worker hardening (src/workers/harden.ts, shared by api.worker and markdown.worker) on stand-in scopes: own
 * globals are deleted, inherited ones shadowed, and only names that are verifiably gone are reported; and
 * api.worker's per-backend policy. (tests/browser/api and tests/browser/markdown check the real scopes.)
 */
import { describe, expect, it } from 'vitest';
import { globalsToSeal } from '../../../src/api/worker/hardening.ts';
import { WORKER_REQUEST_GLOBALS, sealGlobals } from '../../../src/workers/harden.ts';

const api = () => undefined;

describe('sealGlobals', () => {
  it('deletes own globals and leaves everything else alone', () => {
    const scope: Record<string, unknown> = { fetch: api, WebSocket: api, postMessage: api };
    expect(sealGlobals(scope, ['fetch', 'WebSocket'])).toEqual(['fetch', 'WebSocket']);
    expect(Object.keys(scope)).toEqual(['postMessage']);
  });

  it('shadows a global that lives on the prototype chain, read-only', () => {
    const proto = { fetch: api };
    const scope: Record<string, unknown> = Object.create(proto) as Record<string, unknown>;
    expect(sealGlobals(scope, ['fetch'])).toEqual(['fetch']);
    expect(scope['fetch']).toBeUndefined();
    expect(proto.fetch).toBe(api);
    expect(Reflect.set(scope, 'fetch', api)).toBe(false);
    expect(scope['fetch']).toBeUndefined();
  });

  it('reports a global it cannot remove as not sealed', () => {
    const scope = {};
    Object.defineProperty(scope, 'fetch', { value: api, configurable: false });
    expect(sealGlobals(scope, ['fetch', 'EventSource'])).toEqual(['EventSource']);
  });
});

describe('globalsToSeal', () => {
  it('removes fetch only when the mock backend runs (HttpBackend needs it)', () => {
    const always = [
      'XMLHttpRequest',
      'WebSocket',
      'WebSocketStream',
      'WebTransport',
      'EventSource',
      'importScripts',
      'Worker',
      'SharedWorker',
      'caches',
      'FontFace',
      'fonts',
    ];
    expect([...globalsToSeal('http')].sort()).toEqual([...always].sort());
    expect([...globalsToSeal('mock')].sort()).toEqual([...always, 'fetch'].sort());
  });

  it('seals in mock mode exactly what markdown.worker seals: one list for both workers', () => {
    expect([...globalsToSeal('mock')].sort()).toEqual([...WORKER_REQUEST_GLOBALS].sort());
  });
});

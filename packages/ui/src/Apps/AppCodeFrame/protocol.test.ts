/** The bridge protocol's rules, without a frame: parsing, permissions, the in-flight cap, what a refusal reveals. */
import { describe, expect, it, vi } from 'vitest';
import type { AppPermissions } from '../../../../../src/api/contract/index.ts';
import type { AppBridgeHandlers } from '../../types.ts';
import {
  answerBridgeMessage,
  BRIDGE_CHANNEL,
  BRIDGE_LIMITS,
  httpsOriginOf,
  isPermitted,
  parseBridgeMessage,
  type BridgeRequest,
} from './protocol.ts';

const message = (method: string, params: unknown, id: unknown = 1) => ({ channel: BRIDGE_CHANNEL, id, method, params });

function handlers(): AppBridgeHandlers & { readonly calls: string[] } {
  const calls: string[] = [];
  const record =
    <T>(name: string, value: T) =>
    () => {
      calls.push(name);
      return Promise.resolve(value);
    };
  return {
    calls,
    storageGet: record('storageGet', 'v'),
    storageSet: record('storageSet', undefined),
    storageRemove: record('storageRemove', undefined),
    storageKeys: record('storageKeys', ['a']),
    ask: record('ask', 'answer'),
    fetchUrl: record('fetchUrl', { status: 200, contentType: 'text/plain', body: 'ok', extra: 'dropped' }),
  };
}

const ALL: AppPermissions = { storage: true, ai: true, fetchOrigins: ['https://api.example.com'] };
const NONE: AppPermissions = { storage: false, ai: false, fetchOrigins: [] };

describe('parseBridgeMessage', () => {
  it('ignores what is not on the channel', () => {
    for (const data of [null, 'x', 42, [], { id: 1, method: 'storage.get' }, { channel: 'other', method: 'ready' }]) {
      expect(parseBridgeMessage(data)).toEqual({ kind: 'ignore' });
    }
  });

  it('reads ready and resize (clamped)', () => {
    expect(parseBridgeMessage({ channel: BRIDGE_CHANNEL, method: 'ready' })).toEqual({ kind: 'ready' });
    expect(parseBridgeMessage({ channel: BRIDGE_CHANNEL, method: 'resize', height: 99_999 })).toEqual({
      kind: 'resize',
      height: BRIDGE_LIMITS.maxHeight,
    });
    expect(parseBridgeMessage({ channel: BRIDGE_CHANNEL, method: 'resize', height: 1 })).toEqual({
      kind: 'resize',
      height: BRIDGE_LIMITS.minHeight,
    });
    expect(parseBridgeMessage({ channel: BRIDGE_CHANNEL, method: 'resize', height: 'tall' })).toEqual({
      kind: 'invalid',
      id: null,
    });
  });

  it('reads each request, exactly', () => {
    expect(parseBridgeMessage(message('storage.get', { key: 'count' }))).toEqual({
      kind: 'request',
      request: { id: 1, method: 'storage.get', key: 'count' },
    });
    expect(parseBridgeMessage(message('storage.set', { key: 'a.b:c-1', value: '' }))).toMatchObject({
      kind: 'request',
    });
    expect(parseBridgeMessage(message('storage.keys', {}))).toMatchObject({ kind: 'request' });
    expect(parseBridgeMessage(message('ai.ask', { prompt: 'Hi?' }))).toMatchObject({ kind: 'request' });
    expect(parseBridgeMessage(message('net.fetch', { url: 'https://api.example.com/x?y=1' }))).toMatchObject({
      kind: 'request',
    });
  });

  it('answers invalid (with the id, when it has one) for anything malformed or oversized', () => {
    const invalid = [
      message('storage.get', { key: '' }),
      message('storage.get', { key: '../etc' }),
      message('storage.get', { key: 'k'.repeat(BRIDGE_LIMITS.key + 1) }),
      message('storage.get', { key: 'a', extra: 1 }),
      message('storage.set', { key: 'a', value: 'x'.repeat(8 * 1024 + 1) }),
      message('storage.set', { key: 'a', value: 1 }),
      message('ai.ask', { prompt: '   ' }),
      message('ai.ask', { prompt: 'x'.repeat(BRIDGE_LIMITS.prompt + 1) }),
      message('net.fetch', { url: 'http://api.example.com/' }),
      message('net.fetch', { url: 'https://user:pw@api.example.com/' }),
      message('net.fetch', { url: 'javascript:alert(1)' }),
      message('eval', {}),
      message('storage.get', 'key'),
    ];
    for (const data of invalid)
      expect(parseBridgeMessage(data), JSON.stringify(data).slice(0, 80)).toEqual({ kind: 'invalid', id: 1 });
    for (const id of [0, -1, 1.5, '1', null]) {
      expect(parseBridgeMessage(message('storage.get', { key: 'a' }, id))).toEqual({ kind: 'invalid', id: null });
    }
  });
});

describe('permissions', () => {
  const requests: BridgeRequest[] = [
    { id: 1, method: 'storage.get', key: 'a' },
    { id: 2, method: 'storage.keys' },
    { id: 3, method: 'ai.ask', prompt: 'Hi' },
    { id: 4, method: 'net.fetch', url: 'https://api.example.com/rates' },
  ];

  it('allows only what the app declared; fetch only to a declared https origin', () => {
    for (const request of requests) {
      expect(isPermitted(request, ALL)).toBe(true);
      expect(isPermitted(request, NONE)).toBe(false);
    }
    expect(isPermitted({ id: 5, method: 'net.fetch', url: 'https://api.example.com.evil.net/' }, ALL)).toBe(false);
    expect(isPermitted({ id: 6, method: 'net.fetch', url: 'https://api.example.com:8443/' }, ALL)).toBe(false);
    expect(httpsOriginOf('https://API.example.com/a')).toBe('https://api.example.com');
  });
});

describe('answerBridgeMessage', () => {
  it('runs a permitted request and returns plain data only', async () => {
    const h = handlers();
    const reply = await answerBridgeMessage(
      parseBridgeMessage(message('net.fetch', { url: 'https://api.example.com/' })),
      {
        permissions: ALL,
        handlers: h,
        inFlight: 0,
      },
    );
    expect(reply).toEqual({
      channel: BRIDGE_CHANNEL,
      id: 1,
      ok: true,
      result: { status: 200, contentType: 'text/plain', body: 'ok' },
    });
  });

  it('refuses an undeclared permission without calling a handler', async () => {
    const h = handlers();
    for (const data of [message('storage.get', { key: 'a' }), message('ai.ask', { prompt: 'Hi' })]) {
      const reply = await answerBridgeMessage(parseBridgeMessage(data), {
        permissions: NONE,
        handlers: h,
        inFlight: 0,
      });
      expect(reply).toMatchObject({ ok: false, error: { code: 'permission_denied' } });
    }
    expect(h.calls).toEqual([]);
  });

  it('refuses past the in-flight cap', async () => {
    const h = handlers();
    const reply = await answerBridgeMessage(parseBridgeMessage(message('storage.keys', {})), {
      permissions: ALL,
      handlers: h,
      inFlight: BRIDGE_LIMITS.inFlight,
    });
    expect(reply).toMatchObject({ ok: false, error: { code: 'busy' } });
    expect(h.calls).toEqual([]);
  });

  it('turns a handler failure into `failed`, never its message', async () => {
    const h = { ...handlers(), ask: vi.fn(() => Promise.reject(new Error('token abc123 expired'))) };
    const reply = await answerBridgeMessage(parseBridgeMessage(message('ai.ask', { prompt: 'Hi' })), {
      permissions: ALL,
      handlers: h,
      inFlight: 0,
    });
    expect(reply).toEqual({ channel: BRIDGE_CHANNEL, id: 1, ok: false, error: { code: 'failed' } });
    expect(JSON.stringify(reply)).not.toContain('abc123');
  });

  it('sends nothing for ready, resize, an id-less invalid message or a foreign one', async () => {
    const context = { permissions: ALL, handlers: handlers(), inFlight: 0 };
    for (const data of [{ channel: BRIDGE_CHANNEL, method: 'ready' }, { channel: BRIDGE_CHANNEL, id: 'x' }, 'hello']) {
      await expect(answerBridgeMessage(parseBridgeMessage(data), context)).resolves.toBeNull();
    }
  });
});

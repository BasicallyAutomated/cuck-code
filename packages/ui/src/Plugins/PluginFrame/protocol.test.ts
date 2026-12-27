/**
 * The plugin bridge's rules, without a frame (./PluginFrame.browser.test.tsx proves them again with real ones):
 * every message is parsed strictly, every request is checked against the manifest's permissions BEFORE a handler
 * runs, errors are codes only, and what the host invokes must be declared and is stripped of what the plugin may not
 * read.
 */
import { describe, expect, it, vi } from 'vitest';
import type { PluginManifest } from '../../../../../src/api/contract/index.ts';
import type { PluginBridgeHandlers } from '../../types.ts';
import { SANDBOX_CHANNEL } from '../../Sandbox/SandboxFrame/lifecycle.ts';
import {
  answerPluginRequest,
  isPluginPermitted,
  parsePluginMessage,
  PLUGIN_BRIDGE_LIMITS,
  PLUGIN_METHOD_PERMISSIONS,
  scopeInvocation,
  type PluginRequest,
} from './protocol.ts';

const manifest = (overrides: Partial<PluginManifest> = {}): PluginManifest => ({
  manifestVersion: 1,
  id: 'test.plugin',
  version: '1.0.0',
  name: 'Test',
  publisher: 'Tests',
  description: 'Under test.',
  permissions: [],
  contributes: {
    commands: [{ id: 'go', title: 'Go' }],
    panels: [{ id: 'main', title: 'Main' }],
    messageActions: [
      { id: 'count', title: 'Count' },
      { id: 'mine', title: 'Mine', roles: ['user'] },
    ],
    tools: [{ name: 'add', description: 'Adds.', inputSchema: { type: 'object', properties: {} } }],
  },
  ...overrides,
});

const message = (method: string, params: unknown, id: unknown = 1) => ({
  channel: SANDBOX_CHANNEL,
  id,
  method,
  params,
});

function handlers(): PluginBridgeHandlers & { readonly calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    storageGet: (key) => {
      calls.push(`get:${key}`);
      return Promise.resolve('v');
    },
    storageSet: (key, value) => {
      calls.push(`set:${key}=${value}`);
      return Promise.resolve();
    },
    storageRemove: (key) => {
      calls.push(`remove:${key}`);
      return Promise.resolve();
    },
    storageKeys: () => {
      calls.push('keys');
      return Promise.resolve(['a']);
    },
    notify: (text) => {
      calls.push(`notify:${text}`);
    },
    openPanel: (id) => {
      calls.push(`panel:${id}`);
    },
    insertIntoComposer: (text) => {
      calls.push(`compose:${text}`);
      return Promise.resolve(true);
    },
    conversation: () => {
      calls.push('conversation');
      return { id: 'c1', title: 'Launch' };
    },
  };
}

describe('parsePluginMessage', () => {
  it('ignores what is not on the channel', () => {
    expect(parsePluginMessage({ id: 1, method: 'storage.get' })).toEqual({ kind: 'ignore' });
    expect(parsePluginMessage('storage.get')).toEqual({ kind: 'ignore' });
    expect(parsePluginMessage(null)).toEqual({ kind: 'ignore' });
  });

  it('reads each request, and refuses unknown methods, extra fields and bad values as invalid', () => {
    expect(parsePluginMessage(message('storage.get', { key: 'note' }))).toEqual({
      kind: 'request',
      request: { id: 1, method: 'storage.get', key: 'note' },
    });
    expect(parsePluginMessage(message('ui.notify', { text: 'Hi' }))).toMatchObject({ kind: 'request' });
    expect(parsePluginMessage(message('net.fetch', { url: 'https://x' }))).toEqual({ kind: 'invalid', id: 1 });
    expect(parsePluginMessage(message('storage.get', { key: 'note', extra: 1 }))).toEqual({ kind: 'invalid', id: 1 });
    expect(parsePluginMessage(message('storage.get', { key: '../x' }))).toEqual({ kind: 'invalid', id: 1 });
    expect(parsePluginMessage(message('ui.notify', { text: 'x'.repeat(PLUGIN_BRIDGE_LIMITS.notice + 1) }))).toEqual({
      kind: 'invalid',
      id: 1,
    });
    expect(parsePluginMessage(message('ui.notify', { text: '   ' }))).toEqual({ kind: 'invalid', id: 1 });
    expect(parsePluginMessage(message('composer.insert', { text: 7 }))).toEqual({ kind: 'invalid', id: 1 });
    expect(parsePluginMessage(message('storage.keys', {}, 0))).toEqual({ kind: 'invalid', id: null });
    expect(parsePluginMessage(message('storage.keys', {}, 1.5))).toEqual({ kind: 'invalid', id: null });
  });

  it('reads an invocation result, keeping only plain JSON within the cap', () => {
    expect(
      parsePluginMessage({
        channel: SANDBOX_CHANNEL,
        method: 'invoke.result',
        invocation: 3,
        ok: true,
        value: { a: 1 },
      }),
    ).toEqual({
      kind: 'result',
      invocation: 3,
      ok: true,
      value: { a: 1 },
    });
    expect(
      parsePluginMessage({
        channel: SANDBOX_CHANNEL,
        method: 'invoke.result',
        invocation: 3,
        ok: true,
        value: 'x'.repeat(PLUGIN_BRIDGE_LIMITS.result + 10),
      }),
    ).toEqual({ kind: 'result', invocation: 3, ok: false, value: null });
    expect(
      parsePluginMessage({ channel: SANDBOX_CHANNEL, method: 'invoke.result', invocation: 'x', ok: true }),
    ).toEqual({
      kind: 'invalid',
      id: null,
    });
  });
});

describe('permissions', () => {
  it('every method needs its declared permission; opening a panel needs it declared', () => {
    const bare = manifest();
    const requests: readonly PluginRequest[] = [
      { id: 1, method: 'storage.get', key: 'a' },
      { id: 2, method: 'ui.notify', text: 'hi' },
      { id: 3, method: 'composer.insert', text: 'hi' },
      { id: 4, method: 'context.conversation' },
    ];
    for (const request of requests) expect(isPluginPermitted(request, bare)).toBe(false);
    const all = manifest({ permissions: ['storage', 'notify', 'composer.write', 'conversations.read'] });
    for (const request of requests) expect(isPluginPermitted(request, all)).toBe(true);
    expect(isPluginPermitted({ id: 5, method: 'ui.openPanel', panelId: 'main' }, bare)).toBe(true);
    expect(isPluginPermitted({ id: 6, method: 'ui.openPanel', panelId: 'other' }, all)).toBe(false);
    expect(Object.keys(PLUGIN_METHOD_PERMISSIONS)).toHaveLength(8);
  });

  it('a refused request never calls a handler and answers a code, never a message', async () => {
    const recorded = handlers();
    const reply = await answerPluginRequest(
      parsePluginMessage(message('storage.set', { key: 'a', value: 'b' })) as never,
      {
        manifest: manifest(),
        handlers: recorded,
        inFlight: 0,
      },
    );
    expect(reply).toEqual({ channel: SANDBOX_CHANNEL, id: 1, ok: false, error: { code: 'permission_denied' } });
    expect(recorded.calls).toEqual([]);
  });

  it('a permitted request runs; a failing handler answers `failed`; past the cap, `busy`', async () => {
    const recorded = handlers();
    const allowed = manifest({ permissions: ['storage', 'conversations.read'] });
    expect(
      await answerPluginRequest(
        { kind: 'request', request: { id: 1, method: 'storage.get', key: 'a' } },
        {
          manifest: allowed,
          handlers: recorded,
          inFlight: 0,
        },
      ),
    ).toEqual({ channel: SANDBOX_CHANNEL, id: 1, ok: true, result: 'v' });
    expect(
      await answerPluginRequest(
        { kind: 'request', request: { id: 2, method: 'context.conversation' } },
        {
          manifest: allowed,
          handlers: recorded,
          inFlight: 0,
        },
      ),
    ).toEqual({ channel: SANDBOX_CHANNEL, id: 2, ok: true, result: { id: 'c1', title: 'Launch' } });
    const failing = { ...recorded, storageKeys: vi.fn(() => Promise.reject(new Error('secret detail'))) };
    expect(
      await answerPluginRequest(
        { kind: 'request', request: { id: 3, method: 'storage.keys' } },
        {
          manifest: allowed,
          handlers: failing,
          inFlight: 0,
        },
      ),
    ).toEqual({ channel: SANDBOX_CHANNEL, id: 3, ok: false, error: { code: 'failed' } });
    expect(
      await answerPluginRequest(
        { kind: 'request', request: { id: 4, method: 'storage.keys' } },
        {
          manifest: allowed,
          handlers: recorded,
          inFlight: PLUGIN_BRIDGE_LIMITS.inFlight,
        },
      ),
    ).toEqual({ channel: SANDBOX_CHANNEL, id: 4, ok: false, error: { code: 'busy' } });
  });
});

describe('scopeInvocation', () => {
  it('only declared contributions are invoked', () => {
    const declared = manifest();
    expect(scopeInvocation(declared, 'command', 'go', { anything: true })).toEqual({ payload: {} });
    expect(scopeInvocation(declared, 'command', 'nope', {})).toBeNull();
    expect(scopeInvocation(declared, 'tool', 'add', { a: 1 })).toEqual({ payload: { a: 1 } });
    expect(scopeInvocation(declared, 'tool', 'remove', {})).toBeNull();
  });

  it('a message action gets the message text only with messages.read, and only for its roles', () => {
    const payload = { message: { id: 'm1', role: 'assistant', text: 'Secret plans' } };
    expect(scopeInvocation(manifest(), 'messageAction', 'count', payload)).toEqual({
      payload: { message: { id: 'm1', role: 'assistant' } },
    });
    expect(scopeInvocation(manifest({ permissions: ['messages.read'] }), 'messageAction', 'count', payload)).toEqual({
      payload: { message: { id: 'm1', role: 'assistant', text: 'Secret plans' } },
    });
    expect(scopeInvocation(manifest(), 'messageAction', 'mine', payload)).toBeNull();
  });

  it('an event reaches a plugin only when it listed it and holds its permission', () => {
    const data = { type: 'message.created' };
    expect(scopeInvocation(manifest(), 'event', 'message.created', data)).toBeNull();
    expect(scopeInvocation(manifest({ events: ['message.created'] }), 'event', 'message.created', data)).toBeNull();
    expect(
      scopeInvocation(
        manifest({ events: ['message.created'], permissions: ['messages.read'] }),
        'event',
        'message.created',
        data,
      ),
    ).toEqual({ payload: data });
    expect(scopeInvocation(manifest({ events: ['task.assigned'] }), 'event', 'task.assigned', data)).toBeNull();
  });
});

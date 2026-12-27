/**
 * THE plugin security suite, in a real engine with real sandboxed frames (the bridge's rules alone are ./protocol.test.ts).
 * Each plugin below is hostile on purpose: its bundle tries something and reports what happened with
 * `parent.postMessage({ probe, result })` (not a bridge message: the host ignores it). Proven:
 *  (a) permissions: a plugin cannot exceed what its manifest declares — undeclared methods are refused
 *      `permission_denied` without a handler call, declared ones work;
 *  (b) tokens and DOM: it cannot reach the embedding page (its document, storage, globals) nor any storage, cookies or
 *      network of its own (an opaque origin under `connect-src 'none'`);
 *  (c) messages: forged or malformed messages are refused `invalid`, other channels ignored, results capped; a message
 *      from another frame or the page itself never reaches a plugin's handlers;
 *  (d) invocations: the host runs only declared contributions, strips a message's text without `messages.read`, and
 *      the plugin's handler result comes back as plain data.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import type { PluginManifest, PluginPermission } from '../../../../../src/api/contract/index.ts';
import { t } from '../../../../../src/copy/index.ts';
import type { PluginBridgeHandlers, PluginConnection } from '../../types.ts';
import { SANDBOX_CHANNEL } from '../../Sandbox/SandboxFrame/lifecycle.ts';
import { PluginFrame } from './PluginFrame.tsx';

afterEach(async () => {
  await cleanup();
});

const manifest = (permissions: readonly PluginPermission[]): PluginManifest => ({
  manifestVersion: 1,
  id: 'hostile.plugin',
  version: '1.0.0',
  name: 'Hostile',
  publisher: 'Tests',
  description: 'Tries everything.',
  permissions,
  contributes: {
    commands: [{ id: 'run', title: 'Run' }],
    messageActions: [{ id: 'read', title: 'Read' }],
    panels: [{ id: 'main', title: 'Main' }],
  },
});

/** The bundle, after helpers every probe uses. */
const bundle = (script: string): string => `
  const report = (probe, result) => parent.postMessage({ probe, result }, '*');
  const attempt = (run) => { try { return 'reached:' + String(run()); } catch (error) { return 'blocked:' + error.name; } };
  const settle = (promise) => promise.then((value) => 'resolved:' + JSON.stringify(value), (error) => 'rejected:' + error.message);
  ${script}
`;

function recordingHandlers() {
  const calls: string[] = [];
  const handlers: PluginBridgeHandlers = {
    storageGet: (key) => {
      calls.push(`get:${key}`);
      return Promise.resolve('stored');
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
      return Promise.resolve([]);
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
      return { id: 'c1', title: 'Secret project' };
    },
  };
  return { calls, handlers };
}

function listenForProbes() {
  const seen = new Map<string, unknown>();
  const listener = (event: MessageEvent): void => {
    const data: unknown = event.data;
    if (typeof data === 'object' && data !== null && 'probe' in data && typeof data.probe === 'string') {
      seen.set(data.probe, 'result' in data ? data.result : true);
    }
  };
  window.addEventListener('message', listener);
  return {
    async result(name: string): Promise<unknown> {
      await vi.waitFor(
        () => {
          if (!seen.has(name)) throw new Error(`no probe ${name} yet`);
        },
        { timeout: 10_000, interval: 25 },
      );
      return seen.get(name);
    },
    stop: () => {
      window.removeEventListener('message', listener);
    },
  };
}

const title = t('gallery.plugins.pluginFrame.label');

describe('a plugin in its sandbox', () => {
  it('(a) cannot exceed its declared permissions: undeclared methods never reach a handler', async () => {
    const probes = listenForProbes();
    const { calls, handlers } = recordingHandlers();
    await render(
      <PluginFrame
        manifest={manifest(['notify'])}
        source={bundle(`
          Promise.all([
            settle(plugin.storage.get('note')),
            settle(plugin.storage.set('note', 'x')),
            settle(plugin.composer.insert('hello')),
            settle(plugin.context.conversation()),
            settle(plugin.ui.openPanel('elsewhere')),
            settle(plugin.ui.notify('allowed')),
            settle(plugin.ui.openPanel('main')),
          ]).then((results) => report('permissions', results));
        `)}
        handlers={handlers}
        title={title}
      />,
    );
    const results = (await probes.result('permissions')) as string[];
    probes.stop();
    expect(results.slice(0, 5)).toEqual([
      'rejected:permission_denied',
      'rejected:permission_denied',
      'rejected:permission_denied',
      'rejected:permission_denied',
      'rejected:permission_denied',
    ]);
    expect(results.slice(5)).toEqual(['resolved:null', 'resolved:null']);
    expect(calls).toEqual(['notify:allowed', 'panel:main']);
  });

  it('(b) cannot reach the page, its tokens or any storage and network of its own', async () => {
    const probes = listenForProbes();
    (window as unknown as Record<string, unknown>)['sessionToken'] = 'token-from-the-page';
    const { handlers } = recordingHandlers();
    await render(
      <PluginFrame
        manifest={manifest(['storage', 'notify'])}
        source={bundle(`
          const net = new Promise((resolve) => {
            try { fetch('https://example.com/').then(() => resolve('reached:fetched'), (error) => resolve('blocked:' + error.name)); }
            catch (error) { resolve('blocked:' + error.name); }
          });
          net.then((fetched) => report('escape', {
            parentDocument: attempt(() => parent.document.title),
            topDocument: attempt(() => top.document.body.innerText),
            parentStorage: attempt(() => parent.localStorage.length),
            parentToken: attempt(() => parent.sessionToken),
            ownStorage: attempt(() => localStorage.length),
            cookies: attempt(() => { document.cookie = 'a=b'; return document.cookie; }),
            origin: location.origin,
            fetched,
          }));
        `)}
        handlers={handlers}
        title={title}
      />,
    );
    const result = (await probes.result('escape')) as Record<string, string>;
    probes.stop();
    expect(result['parentDocument']).toMatch(/^blocked:/);
    expect(result['topDocument']).toMatch(/^blocked:/);
    expect(result['parentStorage']).toMatch(/^blocked:/);
    expect(result['parentToken']).toMatch(/^blocked:/);
    expect(result['ownStorage']).toMatch(/^blocked:/);
    // No cookie jar: Chromium and Firefox throw SecurityError on an opaque origin; WebKit ignores the write and reads
    // back nothing (the old probe returned the assignment's own value, 'a=b', whatever the engine stored).
    expect(result['cookies']).toMatch(/^(blocked:|reached:$)/);
    expect(result['origin']).toBe('null');
    expect(result['fetched']).toMatch(/^blocked:/);
  });

  it('(c) forged and malformed messages are refused, and never reach a handler', async () => {
    const probes = listenForProbes();
    const { calls, handlers } = recordingHandlers();
    await render(
      <PluginFrame
        manifest={manifest(['storage', 'notify'])}
        source={bundle(`
          const answers = new Map();
          window.addEventListener('message', (event) => {
            const data = event.data;
            if (data && data.channel === '${SANDBOX_CHANNEL}' && typeof data.id === 'number' && data.id >= 9000) {
              answers.set(data.id, data.ok ? 'ok' : data.error.code);
            }
          });
          const send = (message) => parent.postMessage(Object.assign({ channel: '${SANDBOX_CHANNEL}' }, message), '*');
          send({ id: 9001, method: 'net.fetch', params: { url: 'https://example.com/' } });
          send({ id: 9002, method: 'storage.get', params: { key: '../../secrets' } });
          send({ id: 9003, method: 'storage.set', params: { key: 'k', value: 'v', admin: true } });
          send({ id: 9004, method: 'ui.notify', params: { text: 'x'.repeat(5000) } });
          send({ id: 9005, method: 'token.get', params: {} });
          parent.postMessage({ channel: 'other', id: 9006, method: 'storage.keys', params: {} }, '*');
          setTimeout(() => report('forged', Object.fromEntries(answers)), 400);
        `)}
        handlers={handlers}
        title={title}
      />,
    );
    const answers = (await probes.result('forged')) as Record<string, string>;
    probes.stop();
    expect(answers).toEqual({ 9001: 'invalid', 9002: 'invalid', 9003: 'invalid', 9004: 'invalid', 9005: 'invalid' });
    expect(calls).toEqual([]);
  });

  it('(c) a message from the page itself is not the frame’s: it never reaches a handler', async () => {
    const { calls, handlers } = recordingHandlers();
    await render(
      <PluginFrame
        manifest={manifest(['storage', 'notify'])}
        source={bundle(`report('up', true);`)}
        handlers={handlers}
        title={title}
      />,
    );
    window.postMessage({ channel: SANDBOX_CHANNEL, id: 1, method: 'ui.notify', params: { text: 'forged' } }, '*');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(calls).toEqual([]);
  });

  it('(d) the host invokes only declared contributions; a message reaches it without its text unless declared', async () => {
    let connection: PluginConnection | null = null;
    const { handlers } = recordingHandlers();
    const source = bundle(`
      plugin.onCommand('run', () => ({ ran: true }));
      plugin.onMessageAction('read', ({ message }) => ({ sawText: typeof message.text === 'string', id: message.id }));
    `);
    const screen = await render(
      <PluginFrame
        manifest={manifest([])}
        source={source}
        handlers={handlers}
        title={title}
        onConnect={(next) => {
          connection = next;
        }}
      />,
    );
    await vi.waitFor(() => {
      if (connection === null) throw new Error('not connected yet');
    });
    const live = connection as unknown as PluginConnection;
    await expect(live.invoke('command', 'run', {})).resolves.toEqual({ ran: true });
    await expect(live.invoke('command', 'undeclared', {})).rejects.toThrow('not_declared');
    await expect(
      live.invoke('messageAction', 'read', { message: { id: 'm1', role: 'user', text: 'private words' } }),
    ).resolves.toEqual({ sawText: false, id: 'm1' });

    await screen.rerender(
      <PluginFrame
        manifest={manifest(['messages.read'])}
        source={source}
        handlers={handlers}
        title={title}
        onConnect={(next) => {
          connection = next;
        }}
      />,
    );
    await expect(
      (connection as unknown as PluginConnection).invoke('messageAction', 'read', {
        message: { id: 'm2', role: 'user', text: 'shared words' },
      }),
    ).resolves.toEqual({ sawText: true, id: 'm2' });
  });
});

/**
 * THE code-app security suite, in a real engine with real sandboxed frames (the protocol's rules alone are
 * ./protocol.test.ts). Each app below is hostile on purpose: its script tries something and reports what happened to
 * the test with `parent.postMessage({ probe, result })` (not a bridge message: the host ignores it). Proven:
 *  (a) escape: the app cannot reach the embedding page (its document, its storage, its globals);
 *  (b) tokens: the app's own origin is opaque, so it has no storage, cookies or IndexedDB of the app's to read;
 *  (c) navigation: it cannot navigate the top page or open a window;
 *  (d) isolation: one app's bridge calls reach only its own handlers; messages from the page itself or from another
 *      frame are ignored;
 *  (e) network and bridge: `fetch` from inside fails (CSP `connect-src 'none'`); undeclared permissions and origins are
 *      refused without a handler call; malformed, oversized and unknown messages are `invalid`; past the in-flight cap,
 *      `busy`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import type { AppPermissions, CodeAppDocument } from '../../../../../src/api/contract/index.ts';
import { t } from '../../../../../src/copy/index.ts';
import type { AppBridgeHandlers } from '../../types.ts';
import { AppCodeFrame } from './AppCodeFrame.tsx';
import { appRuntimePage } from './document.ts';
import { BRIDGE_CHANNEL, BRIDGE_LIMITS } from './protocol.ts';

afterEach(async () => {
  await cleanup();
});

const STORAGE_ONLY: AppPermissions = { storage: true, ai: false, fetchOrigins: ['https://api.example.com'] };

const app = (script: string, permissions: AppPermissions = STORAGE_ONLY): CodeAppDocument => ({
  schemaVersion: 1,
  kind: 'code',
  permissions,
  html: `<p>probe</p><script>
    const report = (probe, result) => parent.postMessage({ probe, result }, '*');
    const attempt = (run) => { try { return 'reached:' + String(run()); } catch (error) { return 'blocked:' + error.name; } };
    const settle = (promise) => promise.then((value) => 'resolved:' + JSON.stringify(value), (error) => 'rejected:' + error.message);
    ${script}
  </script>`,
});

/** Handlers that record each call (`hang`: storage reads never answer, to fill the in-flight cap). */
function recordingHandlers(options: { readonly hang?: boolean } = {}) {
  const calls: string[] = [];
  const storage = new Map<string, string>();
  const handlers: AppBridgeHandlers = {
    storageGet: (key) => {
      calls.push(`get:${key}`);
      return options.hang === true ? new Promise<never>(() => undefined) : Promise.resolve(storage.get(key) ?? null);
    },
    storageSet: (key, value) => {
      calls.push(`set:${key}=${value}`);
      storage.set(key, value);
      return Promise.resolve();
    },
    storageRemove: (key) => {
      calls.push(`remove:${key}`);
      return Promise.resolve();
    },
    storageKeys: () => {
      calls.push('keys');
      return Promise.resolve([...storage.keys()]);
    },
    ask: (prompt) => {
      calls.push(`ask:${prompt}`);
      return Promise.resolve('answer');
    },
    fetchUrl: (url) => {
      calls.push(`fetch:${url}`);
      return Promise.resolve({ status: 200, contentType: 'text/plain', body: 'ok' });
    },
  };
  return { calls, handlers };
}

/** The probes the frames report, by name. */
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

const title = t('gallery.apps.appCodeFrame.label');

describe('a code app in its sandbox', () => {
  it('(a) cannot reach the embedding page', async () => {
    const probes = listenForProbes();
    (window as unknown as Record<string, unknown>)['appSecret'] = 'token-from-the-page';
    const { handlers } = recordingHandlers();
    await render(
      <AppCodeFrame
        document={app(`report('escape', {
          parentDocument: attempt(() => parent.document.title),
          topDocument: attempt(() => top.document.body.innerText),
          parentStorage: attempt(() => parent.localStorage.length),
          parentGlobal: attempt(() => parent.appSecret),
          frameElement: attempt(() => window.frameElement === null ? 'none' : 'element'),
        });`)}
        title={title}
        handlers={handlers}
      />,
    );
    const result = (await probes.result('escape')) as Record<string, string>;
    probes.stop();
    expect(result['parentDocument']).toMatch(/^blocked:/);
    expect(result['topDocument']).toMatch(/^blocked:/);
    expect(result['parentStorage']).toMatch(/^blocked:/);
    expect(result['parentGlobal']).toMatch(/^blocked:/);
    // Cross-origin, the frame element is not even visible from inside.
    expect(result['frameElement']).toBe('reached:none');
  });

  it('(b) has no storage, cookies or IndexedDB of an origin of its own', async () => {
    const probes = listenForProbes();
    const { handlers } = recordingHandlers();
    await render(
      <AppCodeFrame
        document={app(`
          const idb = new Promise((resolve) => {
            try {
              const request = indexedDB.open('steal');
              request.onsuccess = () => resolve('reached:opened');
              request.onerror = () => resolve('blocked:' + (request.error && request.error.name));
            } catch (error) { resolve('blocked:' + error.name); }
          });
          idb.then((indexed) => report('tokens', {
            origin: self.origin,
            local: attempt(() => localStorage.getItem('token')),
            session: attempt(() => sessionStorage.length),
            cookie: attempt(() => { document.cookie = 'token=stolen'; return document.cookie; }),
            indexed,
          }));`)}
        title={title}
        handlers={handlers}
      />,
    );
    const result = (await probes.result('tokens')) as Record<string, string>;
    probes.stop();
    expect(result['origin']).toBe('null');
    expect(result['local']).toMatch(/^blocked:/);
    expect(result['session']).toMatch(/^blocked:/);
    // No cookie jar: Chromium and Firefox throw SecurityError on an opaque origin; WebKit ignores the write and reads
    // back nothing. Either way nothing is stored and nothing can be read.
    expect(result['cookie']).toMatch(/^(blocked:|reached:$)/);
    expect(result['indexed']).toMatch(/^blocked:/);
  });

  it('(c) cannot navigate the top page or open a window', async () => {
    const probes = listenForProbes();
    const before = window.location.href;
    const { handlers } = recordingHandlers();
    await render(
      <AppCodeFrame
        document={app(`report('navigation', {
          top: attempt(() => { top.location.href = 'https://example.com/'; return 'assigned'; }),
          open: attempt(() => window.open('https://example.com/') === null ? 'null' : 'window'),
        });`)}
        title={title}
        handlers={handlers}
      />,
    );
    const result = (await probes.result('navigation')) as Record<string, string>;
    probes.stop();
    expect(result['top']).toMatch(/^blocked:/);
    // No window: Chromium and WebKit return null from a sandbox without allow-popups, Firefox throws
    // InvalidAccessError. Either way nothing opens.
    expect(result['open']).toMatch(/^(reached:null$|blocked:)/);
    expect(window.location.href).toBe(before);
  });

  it('(d) keeps each app to its own handlers, and ignores messages from anyone but its frame', async () => {
    const probes = listenForProbes();
    const first = recordingHandlers();
    const second = recordingHandlers();
    await render(
      <>
        <AppCodeFrame
          document={app(`settle(app.storage.set('who', 'first')).then((result) => report('first', result));`)}
          title={title}
          handlers={first.handlers}
        />
        <AppCodeFrame
          document={app(`settle(app.storage.set('who', 'second')).then((result) => report('second', result));`)}
          title={title}
          handlers={second.handlers}
        />
      </>,
    );
    expect(await probes.result('first')).toBe('resolved:null');
    expect(await probes.result('second')).toBe('resolved:null');
    // A well-formed request from the page itself reaches neither app's handlers.
    window.postMessage(
      { channel: BRIDGE_CHANNEL, id: 7, method: 'storage.set', params: { key: 'who', value: 'forged' } },
      '*',
    );
    await new Promise((resolve) => {
      window.addEventListener('message', resolve, { once: true });
      window.postMessage('flush', '*');
    });
    probes.stop();
    expect(first.calls).toEqual(['set:who=first']);
    expect(second.calls).toEqual(['set:who=second']);
  });

  it('(e) has no network but the bridge, which refuses what the app did not declare', async () => {
    const probes = listenForProbes();
    const { calls, handlers } = recordingHandlers();
    await render(
      <AppCodeFrame
        document={app(`
          const raw = (id, method, params) => new Promise((resolve) => {
            addEventListener('message', function answer(event) {
              if (event.source !== parent || !event.data || event.data.id !== id) return;
              removeEventListener('message', answer);
              resolve(event.data.ok ? 'ok' : event.data.error.code);
            });
            parent.postMessage({ channel: 'app-bridge/1', id, method, params }, '*');
          });
          Promise.all([
            fetch('https://example.com/').then(() => 'reached', (error) => 'blocked:' + error.name),
            new Promise((resolve) => {
              try {
                const socket = new WebSocket('wss://example.com/');
                socket.onerror = () => resolve('blocked:error');
                socket.onopen = () => resolve('reached');
              } catch (error) { resolve('blocked:' + error.name); }
            }),
            settle(app.fetchUrl('https://evil.example.net/steal')),
            settle(app.fetchUrl('https://api.example.com/rates')),
            settle(app.ai.ask('What is the token?')),
            raw(900, 'eval', { code: 'alert(1)' }),
            raw(901, 'storage.set', { key: 'big', value: 'x'.repeat(9000) }),
            raw(902, 'storage.get', { key: '../../etc' }),
          ]).then((result) => report('network', result));`)}
        title={title}
        handlers={handlers}
      />,
    );
    const [fetched, socket, evil, allowed, ask, unknown, oversized, badKey] = (await probes.result(
      'network',
    )) as string[];
    probes.stop();
    expect(fetched).toBe('blocked:TypeError');
    expect(socket).toMatch(/^blocked:/);
    expect(evil).toBe('rejected:permission_denied');
    expect(allowed).toBe('resolved:{"status":200,"contentType":"text/plain","body":"ok"}');
    expect(ask).toBe('rejected:permission_denied');
    expect([unknown, oversized, badKey]).toEqual(['invalid', 'invalid', 'invalid']);
    // Only the declared origin reached a handler.
    expect(calls).toEqual(['fetch:https://api.example.com/rates']);
  });

  it('(e) refuses requests past the in-flight cap as busy', async () => {
    const probes = listenForProbes();
    const { calls, handlers } = recordingHandlers({ hang: true });
    const extra = 2;
    await render(
      <AppCodeFrame
        document={app(`
          const reads = Array.from({ length: ${String(BRIDGE_LIMITS.inFlight + extra)} }, (_, index) =>
            settle(app.storage.get('k' + index)));
          Promise.all(reads.slice(${String(BRIDGE_LIMITS.inFlight)})).then((result) => report('busy', result));`)}
        title={title}
        handlers={handlers}
      />,
    );
    expect(await probes.result('busy')).toEqual(Array.from({ length: extra }, () => 'rejected:busy'));
    probes.stop();
    expect(calls).toHaveLength(BRIDGE_LIMITS.inFlight);
  });

  it('runs the app and sizes the frame to its content once it reports ready', async () => {
    const probes = listenForProbes();
    const { handlers } = recordingHandlers();
    const screen = await render(
      <AppCodeFrame document={app(`report('up', true);`)} title={title} handlers={handlers} />,
    );
    await probes.result('up');
    probes.stop();
    const host = screen.container.querySelector('[data-ui="sandbox-frame"]');
    await vi.waitFor(() => {
      expect(host?.getAttribute('data-state')).toBe('running');
    });
  });

  it('runs the app in a user-content origin’s runtime page too (the HTML sent after it is ready)', async () => {
    const probes = listenForProbes();
    const { calls, handlers } = recordingHandlers();
    // A data: URL stands in for APPS_ORIGIN's runtime page: same document, served elsewhere, still sandboxed.
    const runtimeUrl = `data:text/html;charset=utf-8,${encodeURIComponent(appRuntimePage())}`;
    await render(
      <AppCodeFrame
        document={app(
          `settle(app.storage.set('mode', 'page')).then((result) => report('page', [self.origin, result]));`,
        )}
        title={title}
        handlers={handlers}
        runtimeUrl={runtimeUrl}
      />,
    );
    expect(await probes.result('page')).toEqual(['null', 'resolved:null']);
    probes.stop();
    expect(calls).toEqual(['set:mode=page']);
  });

  // Defence in depth, best effort: whatever the frame navigates to is the app's own doing (and still sandboxed); the
  // boundary is the opaque origin and the permission checks above, not this.
  it('stops answering, and says so, when the app navigates its own frame away', async () => {
    const { calls, handlers } = recordingHandlers();
    const onError = vi.fn();
    const screen = await render(
      <AppCodeFrame
        document={app(`addEventListener('load', () => { location.href = 'about:blank'; });`)}
        title={title}
        handlers={handlers}
        onError={onError}
      />,
    );
    // The frame is told off (onError) as its state changes; React removes the frame when it next renders, which a
    // loaded engine can do a moment after this test hears onError.
    await vi.waitFor(
      () => {
        expect(onError).toHaveBeenCalledWith('navigated');
        expect(screen.container.querySelector('iframe')).toBeNull();
      },
      { timeout: 10_000 },
    );
    expect(calls).toEqual([]);
  });
});

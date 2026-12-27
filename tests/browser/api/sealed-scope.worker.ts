/**
 * Test worker: seals its own scope as api.worker does (its per-backend policy, the seal shared with
 * markdown.worker), then reports what plain identifier lookups see — the way any other code running in
 * api.worker would reach these APIs — and whether a nested blob: worker (a fresh scope that has fetch
 * again) can still be started. Independent of the hardening's own `Reflect`-based check.
 */
import { globalsToSeal } from '../../../src/api/worker/hardening.ts';
import { sealGlobals } from '../../../src/workers/harden.ts';

// WebWorker-only (or not yet in lib.dom) globals: this file is type-checked with the DOM typings.
declare const importScripts: unknown;
declare const fonts: unknown;
declare const WebSocketStream: unknown;

self.onmessage = (event: MessageEvent<'mock' | 'http'>) => {
  const sealed = sealGlobals(self, globalsToSeal(event.data));
  let nested = 'blocked';
  try {
    // Read through the scope at call time, as compromised code would.
    const NestedWorker = (self as unknown as Record<string, unknown>)['Worker'] as
      (new (url: string) => unknown) | undefined;
    if (NestedWorker !== undefined) {
      new NestedWorker(URL.createObjectURL(new Blob(['postMessage(typeof fetch)'], { type: 'text/javascript' })));
      nested = 'started';
    }
  } catch {
    nested = 'threw';
  }
  self.postMessage({
    sealed,
    nested,
    seen: {
      fetch: typeof fetch,
      XMLHttpRequest: typeof XMLHttpRequest,
      WebSocket: typeof WebSocket,
      WebSocketStream: typeof WebSocketStream,
      WebTransport: typeof WebTransport,
      EventSource: typeof EventSource,
      importScripts: typeof importScripts,
      Worker: typeof Worker,
      SharedWorker: typeof SharedWorker,
      caches: typeof caches,
      FontFace: typeof FontFace,
      fonts: typeof fonts,
    },
  });
};

/**
 * Test worker: seals its own scope exactly as markdown.worker does (src/workers/harden.ts), then reports
 * what it claims to have sealed, what plain identifier lookups see (the way parser code running in
 * markdown.worker would reach these APIs) and whether a nested blob: worker (a fresh scope that has fetch
 * again) can still be started.
 */
import { WORKER_REQUEST_GLOBALS, sealGlobals } from '../../../src/workers/harden.ts';

self.onmessage = () => {
  const sealed = sealGlobals(self, WORKER_REQUEST_GLOBALS);
  const scope = self as unknown as Record<string, unknown>;
  const seen: Record<string, string> = {};
  for (const name of WORKER_REQUEST_GLOBALS) seen[name] = typeof scope[name];
  let nested = 'blocked';
  try {
    // Read through the scope at call time, as compromised code would.
    const NestedWorker = scope['Worker'] as (new (url: string) => unknown) | undefined;
    if (NestedWorker !== undefined) {
      new NestedWorker(URL.createObjectURL(new Blob(['postMessage(typeof fetch)'], { type: 'text/javascript' })));
      nested = 'started';
    }
  } catch {
    nested = 'threw';
  }
  self.postMessage({ sealed, seen, nested });
};

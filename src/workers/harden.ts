/**
 * Worker hardening, shared by api.worker and markdown.worker: once a worker has what it needs, the global
 * APIs it never uses are removed from its scope, so a compromised dependency running there finds no
 * request-capable API by name. One list and one seal function for both workers (a module of its own, with no
 * imports, so test workers can apply exactly this in a real engine):
 *  - markdown.worker needs no I/O at all: it seals every name in WORKER_REQUEST_GLOBALS, `fetch` included;
 *  - api.worker keeps `fetch` while HttpBackend runs (src/api/worker/hardening.ts picks the names per mode).
 * Both report the names they sealed in their ready payload, and browser tests check that list against the
 * real worker scope in each engine.
 *
 * This NARROWS the attack surface; it is not a network boundary. `import()` is syntax, not a global, and
 * still issues a request from a sealed worker. The boundary is the Content-Security-Policy a worker takes
 * from its OWN script response: the web host's headers on the web build, and in the app the shell's asset
 * hook, which gives worker scripts the configured policy (src-tauri/src/asset_csp.rs; Tauri itself sets it
 * on HTML assets only).
 *
 * Environment-neutral (compiled for both the worker and the DOM typings): the scope is just an object.
 */

/** The only request API a worker may still need (api.worker's HttpBackend). */
export const FETCH_GLOBAL = 'fetch';

/**
 * Every other way a dedicated worker can issue a request by name. `Worker`/`SharedWorker` (a nested worker
 * gets a fresh scope with `fetch`), `caches` (Cache.add issues a GET), `FontFace`/`fonts` (font loads),
 * WebTransport and WebSocketStream are as much network entry points as XHR. A name an engine lacks is
 * absent afterwards too, so it is reported as sealed.
 */
export const REQUEST_GLOBALS_BUT_FETCH = [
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
] as const;

/** Every global through which a dedicated worker can issue a request: what a worker without I/O seals. */
export const WORKER_REQUEST_GLOBALS = [FETCH_GLOBAL, ...REQUEST_GLOBALS_BUT_FETCH] as const;

export type WorkerRequestGlobal = (typeof WORKER_REQUEST_GLOBALS)[number];

/**
 * Makes each of `names` unreachable on `scope`; returns the ones that verifiably are afterwards.
 *
 * A delete alone is not proof: an engine may expose a global through the scope's prototype chain, where
 * deleting the (absent) own property changes nothing. Whatever is still reachable afterwards is shadowed by
 * a read-only, non-configurable own `undefined` (so later code cannot redefine it either), and the result
 * lists only the names that are verifiably gone.
 */
export function sealGlobals<N extends string>(scope: object, names: readonly N[]): N[] {
  return names.filter((name) => {
    Reflect.deleteProperty(scope, name);
    if (Reflect.get(scope, name) !== undefined) {
      // Fails (returns false) only if an own property survived the delete as non-configurable; the check
      // below then reports the name as still reachable.
      Reflect.defineProperty(scope, name, {
        value: undefined,
        writable: false,
        enumerable: false,
        configurable: false,
      });
    }
    return Reflect.get(scope, name) === undefined;
  });
}

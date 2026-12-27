/**
 * Tauri runtime detection WITHOUT importing @tauri-apps/* (this file is part of the web bundle).
 *
 * Tauri injects `__TAURI_INTERNALS__` through an init script that runs in the main frame before any page
 * script, so a synchronous `in` check at startup is reliable. It is absent in plain browsers, in workers
 * and in iframes. (`@tauri-apps/api/core`'s `isTauri()` reads a different global, but importing it would
 * drag the package into the web graph.)
 */
export function isTauriRuntime(scope: object = globalThis): boolean {
  return '__TAURI_INTERNALS__' in scope;
}

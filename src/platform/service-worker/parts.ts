/**
 * The app's ONE service worker (`/sw.js`) is composed of parts, each owned by a capability:
 *  - `shellCache` (`offline.shellCache`): the offline shell (./shell-cache.ts);
 *  - `shareTarget` (`reach.shareTarget`): what other apps share to the installed web app (./share-target.ts).
 *
 * Two decisions make a part run: the BUILD compiles it in (tools/vite-plugin-service-worker: the switched-on parts of
 * a web build; every part in the e2e build, for its tests), and the PAGE asks for it in the worker's URL
 * (`/sw.js?parts=shareTarget,shellCache`, src/app/offline: the switches, or `?shellCache` / `?shareTarget` in
 * dev/e2e builds). A part runs only when both say so, so one sw.js serves every combination, and changing the parts
 * the page wants is an ordinary worker update. No part, no worker: the page unregisters it.
 */

export const SW_PARTS = ['shellCache', 'shareTarget'] as const;
export type SwPart = (typeof SW_PARTS)[number];

/** The worker's URL (fixed name: it must not change between deploys, so it is revalidated, never hashed). */
export const SERVICE_WORKER_PATH = '/sw.js';
const PARTS_PARAM = 'parts';

/** The worker URL asking for `parts` (sorted, so the same set is the same URL). */
export function serviceWorkerUrl(parts: readonly SwPart[]): string {
  const sorted = SW_PARTS.filter((part) => parts.includes(part));
  return `${SERVICE_WORKER_PATH}?${PARTS_PARAM}=${sorted.join(',')}`;
}

/** The parts a worker runs: those its URL asks for that its build compiled in. */
export function partsOf(workerUrl: string, compiled: readonly SwPart[]): readonly SwPart[] {
  const asked = new URL(workerUrl).searchParams.get(PARTS_PARAM)?.split(',') ?? [];
  return SW_PARTS.filter((part) => compiled.includes(part) && asked.includes(part));
}

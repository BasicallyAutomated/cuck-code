/**
 * api.worker hardening policy: which globals it seals, per backend. The list and the seal itself are
 * shared with markdown.worker (src/workers/harden.ts, which also explains what this does and does not
 * protect against). Everything request-capable goes; `fetch` too in mock mode, while in http mode
 * HttpBackend needs it. api.worker reports the result (`sealedGlobals`) in its ready payload.
 */
import { FETCH_GLOBAL, REQUEST_GLOBALS_BUT_FETCH, type WorkerRequestGlobal } from '../../workers/harden.ts';

export { sealGlobals } from '../../workers/harden.ts';

export function globalsToSeal(mode: 'mock' | 'http'): readonly WorkerRequestGlobal[] {
  return mode === 'mock' ? [...REQUEST_GLOBALS_BUT_FETCH, FETCH_GLOBAL] : REQUEST_GLOBALS_BUT_FETCH;
}

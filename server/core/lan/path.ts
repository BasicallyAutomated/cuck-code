/** Request paths as the LAN page's listeners compare them (gateway.ts, preview.ts, tls.ts). */
import { posix } from 'node:path';

/** The decoded, normalised path of a raw request target (`//a/../b?x` is `/b`); null when it cannot be decoded. */
export function pathOf(rawUrl: string): string | null {
  try {
    const decoded = decodeURIComponent((rawUrl.split(/[?#]/)[0] ?? '').replaceAll('\\', '/'));
    return posix.normalize(`/${decoded}`).replace(/\/{2,}/g, '/');
  } catch {
    return null;
  }
}

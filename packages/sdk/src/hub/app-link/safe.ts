/**
 * Secret values never cross the app link (hub API 2.0): only references do. `findSecretValue` walks anything about
 * to be sent and names the first place that looks like a value rather than a reference (a key named like a secret
 * holding a string that is not a `secret:` reference). The app refuses to send such a batch; a hub can run the same
 * check on what it receives.
 */
import type { AppLinkJson } from './wire.ts';

const SECRET_KEY =
  /^(?:secret|secrets|value|password|passphrase|token|apiKey|api_key|privateKey|private_key|credential)$/i;
const REFERENCE = /^secret:[\w.-]{1,120}$/;

/** The JSON path of the first secret-looking value in `value`, or null when there is none. */
export function findSecretValue(value: AppLinkJson | undefined, path = '$'): string | null {
  if (value === null || value === undefined || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (const [index, item] of (value as readonly AppLinkJson[]).entries()) {
      const found = findSecretValue(item, `${path}[${String(index)}]`);
      if (found !== null) return found;
    }
    return null;
  }
  for (const [key, item] of Object.entries(value as Readonly<Record<string, AppLinkJson>>)) {
    if (SECRET_KEY.test(key) && typeof item === 'string' && !REFERENCE.test(item)) return `${path}.${key}`;
    const found = findSecretValue(item, `${path}.${key}`);
    if (found !== null) return found;
  }
  return null;
}

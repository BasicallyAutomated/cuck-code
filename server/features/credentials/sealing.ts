/**
 * The credentials store's own key: HKDF over the app secret's `credential-store` purpose
 * (server/core/secrets/app-keys.ts; CREDENTIAL_KEY when the environment sets one), so a credential's ciphertext never
 * shares a key with a project secret's or an AI account's. A value's AAD is its row (`credential/<id>`): a ciphertext
 * copied onto another row cannot be opened. The fingerprint is an HMAC under a key derived from the same base, so it
 * recognises a value inside this install and tells nothing outside it.
 */
import { createHmac, hkdfSync } from 'node:crypto';
import type { AppServices } from '../../core/module.ts';
import { secretFor } from '../../core/secrets/app-keys.ts';
import { credentialKey, open, seal } from '../../core/secrets/index.ts';
import type { FieldValues } from './fields.ts';

const keys = new WeakMap<AppServices['config'], { readonly seal: Buffer; readonly mark: Buffer }>();

function keysOf(services: Pick<AppServices, 'config'>): { readonly seal: Buffer; readonly mark: Buffer } {
  const config = services.config;
  let found = keys.get(config);
  if (found === undefined) {
    const base = credentialKey(secretFor(config, 'credential-store'));
    found = {
      seal: Buffer.from(hkdfSync('sha256', base, 'credential-store', 'credential-store.seal.v1', 32)),
      mark: Buffer.from(hkdfSync('sha256', base, 'credential-store', 'credential-store.fingerprint.v1', 32)),
    };
    keys.set(config, found);
  }
  return found;
}

export const aadOf = (credentialId: string): string => `credential/${credentialId}`;

export function sealValues(services: Pick<AppServices, 'config'>, credentialId: string, values: FieldValues): string {
  return seal(keysOf(services).seal, aadOf(credentialId), JSON.stringify(values));
}

/** The values, or null when they cannot be opened (the app secret changed, or the row was moved). */
export function openValues(
  services: Pick<AppServices, 'config'>,
  credentialId: string,
  sealed: string,
): FieldValues | null {
  try {
    const parsed: unknown = JSON.parse(open(keysOf(services).seal, aadOf(credentialId), sealed));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) if (typeof value === 'string') out[key] = value;
    return out;
  } catch {
    return null;
  }
}

/** 12 hex of an HMAC over the values in key order (the same values give the same fingerprint). */
export function fingerprintOf(services: Pick<AppServices, 'config'>, values: FieldValues): string {
  const canonical = JSON.stringify(Object.entries(values).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return createHmac('sha256', keysOf(services).mark).update(canonical).digest('hex').slice(0, 12);
}

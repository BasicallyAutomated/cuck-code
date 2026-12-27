/**
 * Sealing a credential for storage: AES-256-GCM, a 12-byte random IV per value, a key derived by HKDF from the
 * deployment's secret, and the credential's own reference as the AAD so a ciphertext copied onto another account's
 * row (or another organisation's) fails to open. Format `v1.<iv>.<ciphertext+tag>` (base64url): the version names the
 * key so a deployment can move to a KMS-held one later. Changing the key makes stored values unreadable: the owner
 * enters them again (the vault says so, it never guesses).
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

// Fixed and brand-neutral on purpose: the salt is part of the key, so a rebrand must never change it.
const KEY_SALT = 'app.credentials';
const KEY_INFO = 'credentials.v1';

export class SealError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SealError';
  }
}

/** The 32-byte key from the deployment's secret (CREDENTIAL_KEY, or SERVER_SECRET when none is set). */
export function credentialKey(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, KEY_SALT, KEY_INFO, 32));
}

export function seal(key: Buffer, aad: string, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return `v1.${iv.toString('base64url')}.${body.toString('base64url')}`;
}

export function open(key: Buffer, aad: string, sealed: string): string {
  const [version, iv, body] = sealed.split('.');
  if (version !== 'v1' || iv === undefined || body === undefined) throw new SealError('not a sealed credential');
  const bytes = Buffer.from(body, 'base64url');
  if (bytes.length < 17) throw new SealError('not a sealed credential');
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(bytes.subarray(bytes.length - 16));
    return Buffer.concat([decipher.update(bytes.subarray(0, bytes.length - 16)), decipher.final()]).toString('utf8');
  } catch {
    // The reason is deliberately not the library's: it can echo nothing useful, and a caller must not tell a wrong
    // key from a moved row.
    throw new SealError('the credential could not be opened (wrong key, or moved from its account)');
  }
}

/**
 * Signed webhooks, shared by every module that sends or receives them (the developers module's outgoing webhooks,
 * the triggers' signed inbound and outbound webhooks, A2b.5). Moved here from server/features/developers/secrets.ts
 * (L.3) so a module that is kept in local mode never imports the developers module; that file re-exports these.
 *
 *  - A signing secret (`whsec_` + base64, as the Standard Webhooks spec has it) must be used to sign, so it is
 *    stored ENCRYPTED: AES-256-GCM, a key derived from SERVER_SECRET by HKDF, `v1.<iv>.<ciphertext+tag>`. The
 *    version names the key so a deployment can move to a KMS-held one later. Changing SERVER_SECRET makes stored
 *    secrets unreadable: rotate them (the owner gets a new one).
 *  - Signatures follow Standard Webhooks (https://www.standardwebhooks.com): headers `webhook-id`,
 *    `webhook-timestamp` (unix seconds) and `webhook-signature` (`v1,<base64 HMAC-SHA256>` of
 *    `<id>.<timestamp>.<body>` keyed by the secret's bytes), several space-separated while a secret is rotating.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

/**
 * The HKDF salt and info of the sealing key. They keep the developers module's names on purpose: every secret
 * already stored was sealed under them, and a new name would make all of them unreadable.
 */
const KEY_SALT = 'app-shell.developers';
const KEY_INFO = 'developers.webhook-secret.v1';

export const SIGNING_SECRET_PREFIX = 'whsec_';

/** `whsec_…4f2a`: a secret's prefix and its last four characters, which is all a list shows. */
export const previewOf = (prefix: string, secret: string): string => `${prefix}…${secret.slice(-4)}`;

export interface NewSecret {
  readonly secret: string;
  readonly preview: string;
}

/** A new webhook signing secret: 192 random bits, base64, so a receiver's Standard Webhooks library takes it as is. */
export function newSigningSecret(): NewSecret {
  const secret = `${SIGNING_SECRET_PREFIX}${randomBytes(24).toString('base64')}`;
  return { secret, preview: previewOf(SIGNING_SECRET_PREFIX, secret) };
}

function keyOf(serverSecret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', serverSecret, KEY_SALT, KEY_INFO, 32));
}

/** Encrypts a signing secret for the database. */
export function sealSecret(serverSecret: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyOf(serverSecret), iv);
  const body = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return `v1.${iv.toString('base64url')}.${body.toString('base64url')}`;
}

/** Decrypts what `sealSecret` stored; null when it cannot (another key, a damaged value). */
export function openSecret(serverSecret: string, sealed: string): string | null {
  const [version, iv, body] = sealed.split('.');
  if (version !== 'v1' || iv === undefined || body === undefined) return null;
  try {
    const bytes = Buffer.from(body, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', keyOf(serverSecret), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(bytes.subarray(bytes.length - 16));
    return Buffer.concat([decipher.update(bytes.subarray(0, bytes.length - 16)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** One `v1,<signature>` of a message, keyed by a `whsec_` secret (its base64 part is the key's bytes). */
export function signatureOf(secret: string, id: string, timestamp: number, body: string): string {
  const key = Buffer.from(
    secret.startsWith(SIGNING_SECRET_PREFIX) ? secret.slice(SIGNING_SECRET_PREFIX.length) : secret,
    'base64',
  );
  const signature = createHmac('sha256', key)
    .update(`${id}.${String(timestamp)}.${body}`)
    .digest('base64');
  return `v1,${signature}`;
}

/** The `webhook-signature` header for a message: one signature per current secret, space-separated. */
export const signatureHeader = (secrets: readonly string[], id: string, timestamp: number, body: string): string =>
  secrets.map((secret) => signatureOf(secret, id, timestamp, body)).join(' ');

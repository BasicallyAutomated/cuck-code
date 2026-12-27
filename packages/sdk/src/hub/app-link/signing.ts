/**
 * The app link's device key (hub API 2.0): an Ed25519 pair the app makes at pairing. The private half stays in the
 * app's vault; the hub keeps only the public half. Every request but pairing is signed over the exact bytes below, so
 * a signature made for one request proves nothing for another, and a replay is refused by its nonce and its
 * timestamp. Pure WebCrypto (Node 24 and browsers), shared by both ends so they cannot drift.
 *
 * The signed payload, joined by "\n":
 *
 *   app-link-request-v2
 *   <METHOD>
 *   <path relative to the hub's plugin base, with its query>   (/app/batches)
 *   <timestamp, ms since the epoch>
 *   <nonce, 16 random bytes base64url>
 *   <install id>
 *   <SHA-256 of the body, base64url>                            (of nothing for a GET)
 *
 * The path is relative to the plugin base on purpose: a proxy in front of the hub may mount the plugin elsewhere,
 * and the hub strips its own base before it checks.
 */
import { APP_LINK_HEADERS } from './wire.ts';

export const APP_LINK_REQUEST_DOMAIN = 'app-link-request-v2';
export const APP_LINK_PAIR_DOMAIN = 'app-link-pair-v2';
/** How far a request's timestamp may be from the receiver's clock, either way. */
export const APP_LINK_REPLAY_WINDOW_MS = 5 * 60 * 1000;
export const APP_LINK_NONCE_BYTES = 16;

export const linkBase64url = {
  encode(bytes: Uint8Array): string {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  decode(text: string): Uint8Array<ArrayBuffer> {
    if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error('not base64url');
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  },
};

const encoder = new TextEncoder();

/** The bytes of a body: nothing, a JSON text, or raw bytes. */
export function bodyBytes(body: string | Uint8Array | null | undefined): Uint8Array<ArrayBuffer> {
  const bytes =
    body === null || body === undefined ? new Uint8Array() : typeof body === 'string' ? encoder.encode(body) : body;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

/** SHA-256 of a body, base64url. */
export async function linkBodyDigest(body: string | Uint8Array | null | undefined): Promise<string> {
  return linkBase64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', bodyBytes(body))));
}

export interface AppLinkSignedParts {
  readonly method: string;
  readonly path: string;
  readonly timestamp: number;
  readonly nonce: string;
  readonly installId: string;
  readonly bodyDigest: string;
}

/** The exact bytes a request's signature covers. */
export function linkRequestPayload(parts: AppLinkSignedParts): Uint8Array<ArrayBuffer> {
  return encoder.encode(
    [
      APP_LINK_REQUEST_DOMAIN,
      parts.method.toUpperCase(),
      parts.path,
      String(parts.timestamp),
      parts.nonce,
      parts.installId,
      parts.bodyDigest,
    ].join('\n'),
  );
}

/** The exact bytes a pairing's proof covers: it binds the code to the key, so a seen code cannot pair another key. */
export function linkPairingPayload(
  code: string,
  publicKey: string,
  name: string,
  timestamp: number,
): Uint8Array<ArrayBuffer> {
  return encoder.encode([APP_LINK_PAIR_DOMAIN, code, publicKey, name, String(timestamp)].join('\n'));
}

export function newLinkNonce(): string {
  return linkBase64url.encode(crypto.getRandomValues(new Uint8Array(APP_LINK_NONCE_BYTES)));
}

/** Whether a timestamp is inside the replay window around `now`. */
export const linkWithinWindow = (timestamp: number, now: number): boolean =>
  Number.isSafeInteger(timestamp) && Math.abs(now - timestamp) <= APP_LINK_REPLAY_WINDOW_MS;

/** A fresh device key: the raw public half and the PKCS#8 private half, both base64url. */
export interface AppLinkKeyPair {
  readonly publicKey: string;
  readonly privateKey: string;
}

export async function generateAppLinkKey(): Promise<AppLinkKeyPair> {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  return { publicKey: linkBase64url.encode(raw), privateKey: linkBase64url.encode(pkcs8) };
}

/** Signs bytes with a PKCS#8 private key (base64url); answers the signature, base64url. */
export async function signWithLinkKey(privateKey: string, payload: Uint8Array<ArrayBuffer>): Promise<string> {
  const key = await crypto.subtle.importKey('pkcs8', linkBase64url.decode(privateKey), { name: 'Ed25519' }, false, [
    'sign',
  ]);
  return linkBase64url.encode(new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key, payload)));
}

/** Checks an Ed25519 signature with a raw public key (base64url); false on any malformed input. */
export async function verifyLinkSignature(
  publicKey: string,
  payload: Uint8Array<ArrayBuffer>,
  signature: string,
): Promise<boolean> {
  try {
    const raw = linkBase64url.decode(publicKey);
    const sig = linkBase64url.decode(signature);
    if (raw.length !== 32 || sig.length !== 64) return false;
    const key = await crypto.subtle.importKey('raw', raw, { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'Ed25519' }, key, sig, payload);
  } catch {
    return false;
  }
}

/** What signs the app's requests: its install id and its private key (held by the caller; never sent). */
export interface AppLinkSigner {
  readonly installId: string;
  sign(payload: Uint8Array<ArrayBuffer>): Promise<string>;
}

export const signerFromKey = (installId: string, privateKey: string): AppLinkSigner => ({
  installId,
  sign: (payload) => signWithLinkKey(privateKey, payload),
});

/** The four headers of one signed request. */
export async function signLinkRequest(
  signer: AppLinkSigner,
  request: { readonly method: string; readonly path: string; readonly body: string | Uint8Array | null },
  now: number = Date.now(),
): Promise<Record<string, string>> {
  const nonce = newLinkNonce();
  const parts: AppLinkSignedParts = {
    method: request.method,
    path: request.path,
    timestamp: now,
    nonce,
    installId: signer.installId,
    bodyDigest: await linkBodyDigest(request.body),
  };
  return {
    [APP_LINK_HEADERS.install]: signer.installId,
    [APP_LINK_HEADERS.timestamp]: String(now),
    [APP_LINK_HEADERS.nonce]: nonce,
    [APP_LINK_HEADERS.signature]: await signer.sign(linkRequestPayload(parts)),
  };
}

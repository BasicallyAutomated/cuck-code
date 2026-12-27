/**
 * Bytes ⇄ base64 (the realtime connection's JSON frames carry audio this way: voice mode's microphone chunks and
 * spoken replies). `atob`/`btoa` over binary strings, in slices that stay within argument limits:
 * `Uint8Array.fromBase64` is too new for the WebKit and Firefox floors.
 */

/** Bytes per `String.fromCharCode` call. */
const SLICE = 0x8000;

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let start = 0; start < bytes.length; start += SLICE) {
    binary += String.fromCharCode(...bytes.subarray(start, start + SLICE));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/**
 * Bytes ⇄ base64url without padding (RFC 4648 §5): how WebAuthn's JSON forms carry challenges, credential ids and
 * signatures (the passkey adapter's fallback for browsers without `parseCreationOptionsFromJSON`, and the mock).
 */
export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  return base64ToBytes(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
}

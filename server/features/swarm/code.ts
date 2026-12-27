/**
 * The swarm's pairing code (L.23): `XXXX-XXXX-TTTT`. The first eight characters are a one-time code (the machines
 * module's shape: 40 bits, shown once, stored as SHA-256, 10 minutes, one use). The last four are a TAG of the
 * certificate the instance that made it presents: HMAC-SHA256 keyed by the code over that certificate's fingerprint.
 *
 * The tag is what keeps the code from going to the wrong instance. A beacon can claim anything, so before the
 * joining instance sends the code anywhere, it computes the tag for the certificate the peer in its list advertises
 * and compares it with the one typed: a different instance (another certificate) gets a different tag, and the code
 * never leaves this machine. The tag is not secret; the code is. The connection then pins that certificate, so the
 * TLS handshake proves the peer holds it.
 */
import { createHmac } from 'node:crypto';
import {
  isPairingCode,
  normalizeCode,
  PAIRING_CODE_ALPHABET,
  PAIRING_CODE_LENGTH,
} from '../../../packages/tool-host/src/wire/worker-auth.ts';
import { normalizePin } from '../../../packages/cli/src/worker/pin.ts';

const TAG_LENGTH = 4;
const TAG_DOMAIN = 'cuck-swarm-pair-v1';

/** The tag of `code` for the certificate with `fingerprint` (any spelling); null when the fingerprint is not one. */
export function tagOf(code: string, fingerprint: string): string | null {
  const pin = normalizePin(fingerprint);
  if (pin === null) return null;
  const mac = createHmac('sha256', normalizeCode(code)).update(`${TAG_DOMAIN}\n${pin}`).digest();
  let tag = '';
  for (let index = 0; index < TAG_LENGTH; index += 1) tag += PAIRING_CODE_ALPHABET[(mac[index] ?? 0) & 31] ?? '0';
  return tag;
}

/** The code as shown: `ABCD-EFGH-TAG1`. */
export function displayCode(code: string, fingerprint: string): string {
  const tag = tagOf(code, fingerprint) ?? '';
  const normal = normalizeCode(code);
  return `${normal.slice(0, 4)}-${normal.slice(4)}-${tag}`;
}

/** A typed code split into its one-time part and its tag; null when it has neither shape. */
export function splitCode(typed: string): { readonly code: string; readonly tag: string } | null {
  const normal = normalizeCode(typed);
  if (normal.length !== PAIRING_CODE_LENGTH + TAG_LENGTH) return null;
  const code = normal.slice(0, PAIRING_CODE_LENGTH);
  const tag = normal.slice(PAIRING_CODE_LENGTH);
  return isPairingCode(code) && isPairingCode(`${tag}${tag}`) ? { code, tag } : null;
}

/** Whether a typed code was made by the instance presenting `fingerprint`. */
export function codeMatches(typed: { readonly code: string; readonly tag: string }, fingerprint: string): boolean {
  return tagOf(typed.code, fingerprint) === typed.tag;
}

/**
 * The pure parts of Settings › Where this window works (./ServerSection.tsx): how a certificate fingerprint is shown,
 * which code a failed server command answered, and which actions the section offers for a status. No I/O.
 */
import type { RemoteServerError, RemoteServerState, RemoteServerStatus } from '../../../platform/index.ts';

const KNOWN_ERRORS: readonly RemoteServerError[] = [
  'not-enabled',
  'invalid-address',
  'plain-http',
  'invalid-fingerprint',
  'unreachable',
  'not-tls',
  'wrong-password',
  'locked',
  'pin-mismatch',
  'not-a-server',
  'engine-missing',
  'failed',
];

/** A SHA-256 fingerprint as certificate viewers print it (`AB:CD:…`), from 64 hex in any case. Anything else as is. */
export function formatFingerprint(hex: string): string {
  const bare = hex.replace(/[:\s]/g, '');
  if (!/^[0-9a-fA-F]{64}$/.test(bare)) return hex;
  return (bare.toUpperCase().match(/.{2}/g) ?? []).join(':');
}

/** The code a server command rejected with (`failed` for anything unexpected). */
export function remoteErrorOf(reason: unknown): RemoteServerError {
  const message = reason instanceof Error ? reason.message : reason;
  return KNOWN_ERRORS.find((code) => code === message) ?? 'failed';
}

/** The copy key of a relay state (`localMode.server.state.<key>`). */
export function stateKey(
  state: RemoteServerState,
): 'connecting' | 'ready' | 'unreachable' | 'signedOut' | 'pinMismatch' {
  switch (state) {
    case 'signed-out':
      return 'signedOut';
    case 'pin-mismatch':
      return 'pinMismatch';
    default:
      return state;
  }
}

/** What the person can do from a status, in the order the section shows it. */
export type ServerAction = 'connect' | 'sign-in-again' | 'connect-other' | 'use-this-computer';

export function serverActions(status: RemoteServerStatus): readonly ServerAction[] {
  if (status.mode === 'local') return ['connect'];
  const again: readonly ServerAction[] = status.state === 'signed-out' ? ['sign-in-again'] : [];
  return [...again, 'connect-other', 'use-this-computer'];
}

/**
 * Where a failed connect leaves the dialog: on the password (a wrong one, or locked out for a minute: try again),
 * or back at the address (the certificate changed, or anything that makes the checked fingerprint stale).
 */
export function afterConnectError(code: RemoteServerError): 'password' | 'address' {
  return code === 'wrong-password' || code === 'locked' || code === 'unreachable' ? 'password' : 'address';
}

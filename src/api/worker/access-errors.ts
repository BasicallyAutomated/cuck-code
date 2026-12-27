/**
 * What the pieces in front of the engine answer, as contract error codes. A linked desktop window's relay
 * (server/core/remote/relay.ts `RELAY_ERRORS`) and the LAN page's gateway (server/core/lan/gateway.ts, forward.ts)
 * answer a bare `{ error: '<code>' }`, not the contract's envelope; read as a status only, a relay's 503 for a window
 * the server signed out was "The service is temporarily unavailable." on every panel (2026-11-23). These say what
 * happened instead: signed out (the app shell then shows the sign-in state, src/app/server-access), the server's
 * certificate changed, or the engine not answering.
 */
import type { ApiErrorCode } from '../contract/index.ts';

interface AccessError {
  readonly code: ApiErrorCode;
  readonly retryable: boolean;
}

/** The bare codes, a protocol table (the relay's `RELAY_ERRORS` and the gateway's answers). */
const ACCESS_ERRORS = {
  // The relay: the server refused this window's sign-in (it ended: expired, signed out, the password changed).
  'server-sign-in-needed': { code: 'signed_out', retryable: false },
  // The LAN page's gateway: this browser's sign-in ended.
  'password-required': { code: 'signed_out', retryable: false },
  // The relay: the server presented another certificate than the pinned one; nothing was sent.
  'server-certificate-changed': { code: 'certificate_changed', retryable: false },
  // The relay (the server) or the gateway (its engine) did not answer.
  'engine-unavailable': { code: 'engine_unreachable', retryable: true },
} as const satisfies Readonly<Record<string, AccessError>>;
const BY_CODE: Readonly<Record<string, AccessError>> = ACCESS_ERRORS;

/** The contract code of a relay's or gateway's bare answer (`{ error: '<code>' }`), or null when it is not one. */
export function accessErrorOf(body: unknown): AccessError | null {
  if (typeof body !== 'object' || body === null) return null;
  const error = (body as { readonly error?: unknown }).error;
  if (typeof error !== 'string' || !Object.hasOwn(BY_CODE, error)) return null;
  return BY_CODE[error] ?? null;
}

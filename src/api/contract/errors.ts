/**
 * Error envelope for every non-2xx response and for stream failures.
 * The UI NEVER renders `message` as copy: it maps `code` to a copy-catalog key (src/copy/en/errors.ts)
 * and shows `requestId` only in a diagnostic disclosure.
 */
export const API_ERROR_CODES = [
  'network',
  'timeout',
  'unauthorized',
  'forbidden',
  'not_found',
  'conflict',
  'rate_limited',
  'validation',
  'server',
  'unavailable',
  'stream_interrupted',
  'cancelled',
  'unknown',
  /** A plan limit is spent (a usage meter, capability `billing`): HTTP 402. Not retryable until the plan changes. */
  'limit_reached',
  /** A per-item quota is used up (an app's records or storage, APP_QUOTAS): delete something first. */
  'quota_exceeded',
  /**
   * A sensitive action needs a fresh proof of identity (capability group `security`): HTTP 403. Re-authenticate
   * (`POST /v1/auth/reauth`) and retry; src/app/security's `useReauth` does both.
   */
  'reauth_required',
  /**
   * The server this page works on signed it out (a linked desktop window's relay answers `server-sign-in-needed`;
   * the LAN page's gateway refuses an ended sign-in with `password-required`). Sign in again; the app shell shows
   * the sign-in state instead of every panel's error (src/app/server-access). Never sent by the engine itself.
   */
  'signed_out',
  /**
   * The server presented a certificate other than the one the person checked (the relay's
   * `server-certificate-changed`): nothing was sent. Check the new fingerprint. Never sent by the engine itself.
   */
  'certificate_changed',
  /**
   * The app's engine (the server a desktop window works on, or the engine behind the LAN page) did not answer (the
   * relay's or the gateway's `engine-unavailable`). Retryable. Never sent by the engine itself.
   */
  'engine_unreachable',
  /**
   * The model the person picked could not answer (no account, a limited or refused account, rate limited, its server
   * not answering, a vendor error, a policy block), and NO other model answered in its place: the reply's text says
   * why. Pick another model (or fix the account) and retry; never retried by itself.
   */
  'model_unavailable',
  /**
   * The organisation's AI spend tripwire is tripped: billed models are paused (HTTP 409). An admin resumes on the
   * Spending tab; a local ($0) model still answers. Never retried by itself.
   */
  'spend_paused',
  /**
   * The session is open in its harness's terminal (terminal mode: POST /v1/code/sessions/:sessionId/terminal), which
   * is its one writer until that terminal ends: a message sent here is refused (HTTP 409). End the terminal first.
   */
  'session_in_terminal',
  /**
   * A reply is still being written in the conversation (HTTP 409): a send, an edit, a regenerate or a change of
   * version waits for it to end (the chat queues a send and sends it then). Not a version conflict.
   */
  'reply_running',
  /**
   * An SSH machine's test failed while it was added or changed (POST /v1/machines/ssh, PATCH /v1/machines/:id/ssh;
   * src/api/contract/machines.ts `SshMachineProblem`), sent with 409: its host key is not the pinned one, it refused
   * the key, the key could not be read, it could not be reached or did not answer, it has no SFTP or no POSIX shell,
   * or the folder is not there (a change may ask for it to be made: `createFolder`). Nothing was saved.
   */
  'ssh_host_key_changed',
  'ssh_auth_failed',
  'ssh_credential_refused',
  'ssh_unreachable',
  'ssh_timeout',
  'ssh_no_sftp',
  'ssh_not_posix',
  'ssh_no_folder',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export interface ApiErrorBody {
  readonly code: ApiErrorCode;
  /** Developer-facing detail; not localized; never shown as UI copy. */
  readonly message: string;
  readonly retryable: boolean;
  readonly requestId: string;
  /** The server's `Retry-After`, in ms, when it sent one (the engine_unreachable poll honours it). */
  readonly retryAfterMs?: number;
}

export interface ApiError {
  readonly error: ApiErrorBody;
}

export function isApiError(value: unknown): value is ApiError {
  if (typeof value !== 'object' || value === null || !('error' in value)) return false;
  const body: unknown = value.error;
  return (
    typeof body === 'object' &&
    body !== null &&
    'code' in body &&
    typeof body.code === 'string' &&
    (API_ERROR_CODES as readonly string[]).includes(body.code)
  );
}

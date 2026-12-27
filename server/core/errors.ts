/**
 * Errors as the contract has them (src/api/contract/errors.ts, docs/api-contract.md › Errors): every non-2xx answer
 * is `{ error: { code, message, retryable, requestId } }`. Handlers throw `HttpError` (or one of the shorthands);
 * the app's error handler (./http/errors.ts) turns it, and anything else, into the envelope. `message` is for
 * developers: plain English, never user copy, never a secret or another tenant's data.
 */
import type { ApiErrorBody, ApiErrorCode } from '../../src/api/contract/errors.ts';

/** The HTTP status each code is sent with (the client derives the code from it when a body has no envelope). */
export const STATUS_OF: Readonly<Record<ApiErrorCode, number>> = {
  network: 502,
  timeout: 504,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  validation: 400,
  server: 500,
  unavailable: 503,
  stream_interrupted: 502,
  cancelled: 499,
  unknown: 400,
  limit_reached: 402,
  quota_exceeded: 403,
  reauth_required: 403,
  // Said by the desktop relay and the LAN gateway in front of the engine (src/api/contract/errors.ts), never by it.
  signed_out: 401,
  certificate_changed: 502,
  engine_unreachable: 502,
  // A reply's own end (the picked model could not run), never an HTTP answer of its own.
  model_unavailable: 503,
  // The organisation's spend tripwire is tripped (../features/spend-tripwire/hold.ts): billed models are paused.
  spend_paused: 409,
  // The session is open in its terminal (../features/sessions/terminal): one writer at a time.
  session_in_terminal: 409,
  // A reply still streams in the conversation (../features/chat/stream.ts › refuseWhileStreaming).
  reply_running: 409,
  // An SSH machine's failed test on an add or a change (../features/machines/panel.ts): nothing was saved.
  ssh_host_key_changed: 409,
  ssh_auth_failed: 409,
  ssh_credential_refused: 409,
  ssh_unreachable: 409,
  ssh_timeout: 409,
  ssh_no_sftp: 409,
  ssh_not_posix: 409,
  ssh_no_folder: 409,
};

const RETRYABLE: ReadonlySet<ApiErrorCode> = new Set([
  'network',
  'timeout',
  'rate_limited',
  'server',
  'unavailable',
  'stream_interrupted',
  'engine_unreachable',
]);

export class HttpError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly retryable: boolean;
  /** Extra response headers (`retry-after`). */
  readonly headers: Readonly<Record<string, string>>;

  constructor(
    code: ApiErrorCode,
    message: string,
    options: { readonly status?: number; readonly retryable?: boolean; readonly headers?: Record<string, string> } = {},
  ) {
    super(message);
    this.name = 'HttpError';
    this.code = code;
    this.status = options.status ?? STATUS_OF[code];
    this.retryable = options.retryable ?? RETRYABLE.has(code);
    this.headers = options.headers ?? {};
  }

  body(requestId: string): { readonly error: ApiErrorBody } {
    return { error: { code: this.code, message: this.message, retryable: this.retryable, requestId } };
  }
}

export const unauthorized = (message = 'Sign in first.') => new HttpError('unauthorized', message);
export const forbidden = (message = 'Not allowed.') => new HttpError('forbidden', message);
export const notFound = (what = 'The resource') => new HttpError('not_found', `${what} does not exist.`);
export const conflict = (message: string) => new HttpError('conflict', message);
export const validation = (message: string) => new HttpError('validation', message);

/**
 * Error plumbing shared by the main-thread facade and api.worker (environment-neutral).
 *
 *  - Backends reject with `ApiFailure`, an RpcError whose `data` is the contract ApiErrorBody, so it
 *    crosses the worker boundary intact (the RPC server keeps an RpcError's code and data).
 *  - The facade turns anything a call can reject with — ApiFailure, RPC runtime errors (worker crashed,
 *    disposed, aborted), stray exceptions — into an ApiErrorBody with `toApiErrorBody`.
 * Client-side failures have no server request, so their `requestId` is empty.
 */
import { API_ERROR_CODES, type ApiErrorBody, type ApiErrorCode } from './contract/index.ts';
import { ApiRequestError } from './client.ts';
import { RpcError } from '../workers/rpc/client.ts';

/** RpcError code that marks `data` as an ApiErrorBody. */
export const API_FAILURE_CODE = 'api-error';

export class ApiFailure extends RpcError {
  readonly body: ApiErrorBody;

  constructor(body: ApiErrorBody) {
    super(API_FAILURE_CODE, body.message, body);
    this.name = 'ApiFailure';
    this.body = body;
  }
}

export function isApiErrorBody(value: unknown): value is ApiErrorBody {
  if (typeof value !== 'object' || value === null) return false;
  const body = value as Readonly<Record<string, unknown>>;
  return (
    typeof body['code'] === 'string' &&
    (API_ERROR_CODES as readonly string[]).includes(body['code']) &&
    typeof body['message'] === 'string' &&
    typeof body['retryable'] === 'boolean' &&
    typeof body['requestId'] === 'string'
  );
}

/**
 * The message of an upload whose file the browser could not read (it changed or moved after it was picked, or it sits
 * in a cloud folder not on this computer; 2026-12-11, Sample.zip): the page says it in words.
 */
export const UNREADABLE_FILE = 'file-unreadable';

export function clientErrorBody(code: ApiErrorCode, message: string, retryable: boolean): ApiErrorBody {
  return { code, message, retryable, requestId: '' };
}

/** The rejection for an aborted request (the caller's AbortSignal, or the backend shutting down). */
export function abortedFailure(): ApiFailure {
  return new ApiFailure(clientErrorBody('cancelled', 'request aborted', false));
}

/** True for an AbortError / TimeoutError (a fetch or stream read that was aborted). */
export function isAbortLike(error: unknown): boolean {
  return abortMessage(error) !== undefined;
}

/** Structural: DOMException is not an Error subclass in every engine (nor in jsdom). */
function abortMessage(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { name, message } = error as { readonly name?: unknown; readonly message?: unknown };
  if (name !== 'AbortError' && name !== 'TimeoutError') return undefined;
  return typeof message === 'string' ? message : name;
}

/**
 * Maps any rejection to the contract error body. `context` matters for a dead worker: a request can be
 * retried against the respawned worker ('unavailable'), a stream cannot resume ('stream_interrupted').
 */
export function toApiErrorBody(error: unknown, context: 'request' | 'stream' = 'request'): ApiErrorBody {
  if (error instanceof ApiRequestError) return error.body;
  if (error instanceof RpcError) {
    if (isApiErrorBody(error.data)) return error.data;
    switch (error.code) {
      case 'cancelled':
      case 'disposed':
        return clientErrorBody('cancelled', error.message, false);
      case 'timeout':
        return clientErrorBody('timeout', error.message, true);
      case 'worker-crashed':
        return clientErrorBody(context === 'stream' ? 'stream_interrupted' : 'unavailable', error.message, true);
      case 'degraded':
        // The circuit breaker is open for the rest of the session: retrying cannot help.
        return clientErrorBody('unavailable', error.message, false);
      default:
        return clientErrorBody('unknown', error.message, false);
    }
  }
  const aborted = abortMessage(error);
  if (aborted !== undefined) return clientErrorBody('cancelled', aborted, false);
  return clientErrorBody(
    'unknown',
    error instanceof Error ? `${error.name}: ${error.message}` : 'non-error rejection',
    false,
  );
}

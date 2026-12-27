/**
 * Glue from TanStack Query results to the UI library's `AsyncState` (what StateView renders), shared by
 * every server-backed page section.
 */
import { ApiFailure } from '../../api/errors.ts';
import { ApiRequestError } from '../../api/index.ts';
import { isApiError, type ApiErrorBody } from '../../api/contract/index.ts';
import type { AsyncState } from '@cuckcode/ui';

/**
 * The contract error body behind a failure. The UI maps `code` to catalog copy and never renders `message`;
 * a non-API failure (a bug, an aborted chunk) becomes `unknown` with only the error's class name as detail.
 */
export function toApiErrorBody(error: unknown): ApiErrorBody {
  if (error instanceof ApiRequestError) return error.body;
  // An upload's refusal, rethrown on the page as the worker's error (an import's or a transfer's uploads).
  if (error instanceof ApiFailure) return error.body;
  if (isApiError(error)) return error.error;
  return {
    code: 'unknown',
    message: error instanceof Error ? error.name : typeof error,
    retryable: true,
    requestId: '',
  };
}

interface QueryLike<T> {
  readonly status: 'pending' | 'error' | 'success';
  readonly data: T | undefined;
  readonly error: unknown;
}

/**
 * Loaded data wins over a later background failure (the page keeps showing what it has); a failure with no
 * data is the error state, with `retry` when given.
 */
export function toAsyncState<T>(query: QueryLike<T>, retry?: () => void): AsyncState<T> {
  if (query.data !== undefined) return { status: 'success', data: query.data };
  if (query.status === 'error') {
    const error = toApiErrorBody(query.error);
    return retry ? { status: 'error', error, retry } : { status: 'error', error };
  }
  return { status: 'loading' };
}

/**
 * The `message.error` a reply's stream ends with when it fails (sendCodeMessage answers 200 and says so inside): a
 * refusal (an HttpError) keeps its own code, message and retryable flag, so the page says what happened and what to do;
 * anything else is `server`.
 */
import type { ApiErrorBody } from '../../../src/api/contract/errors.ts';
import { HttpError } from '../../core/errors.ts';

export function streamErrorOf(error: unknown, requestId: string): ApiErrorBody {
  if (error instanceof HttpError)
    return { code: error.code, message: error.message, retryable: error.retryable, requestId };
  return {
    code: 'server',
    message: error instanceof Error ? error.message : 'the reply failed',
    retryable: false,
    requestId,
  };
}

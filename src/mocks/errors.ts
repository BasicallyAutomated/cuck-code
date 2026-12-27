/**
 * ApiError fixtures shared by the stub-data files, plus the backend's own refusals (bad page query,
 * unknown resource, conflicting stream). `message` is developer-facing detail and never UI copy; the UI
 * maps `code` to the copy catalog. Request ids are fixed so a served error equals its export.
 */
import type { ApiError, ApiErrorCode } from '../api/contract/index.ts';

export function apiError(code: ApiErrorCode, message: string, requestId: string, retryable: boolean): ApiError {
  return { error: { code, message, retryable, requestId } };
}

/** Errors the mock backend raises on its own (not scenario variants). */
export const backendErrors = {
  /** `limit` below 1, a malformed cursor, or both `before` and `after`. */
  invalidPageQuery: apiError(
    'validation',
    'Invalid page query (limit, before/after cursor).',
    'mock-req-validation-page',
    false,
  ),
  /** Blank message content. */
  emptyContent: apiError('validation', 'Message content must not be blank.', 'mock-req-validation-content', false),
  conversationNotFound: apiError('not_found', 'Conversation not found.', 'mock-req-not-found-conversation', false),
  messageNotFound: apiError('not_found', 'Message not found.', 'mock-req-not-found-message', false),
  /** Regenerate targets a user message. */
  notRegenerable: apiError(
    'validation',
    'Only assistant messages can be regenerated.',
    'mock-req-validation-regenerate',
    false,
  ),
  /** Edit targets an assistant message. */
  notEditable: apiError('validation', 'Only user messages can be edited.', 'mock-req-validation-edit', false),
  /** A second stream while one is running in the same conversation. */
  streamInProgress: apiError(
    'reply_running',
    'A response is already streaming in this conversation.',
    'mock-req-conflict-stream',
    false,
  ),
  /** Cancel for a stream that already ended. */
  streamNotActive: apiError('conflict', 'The stream is no longer active.', 'mock-req-conflict-cancel', false),
  /** A feature's mock fragment did not load (its chunk failed to download, e.g. offline after a deploy). */
  fragmentUnavailable: apiError(
    'unavailable',
    'This part of the mock backend could not be loaded.',
    'mock-req-unavailable-fragment',
    true,
  ),
  /** PATCH naming a section or field that does not exist, or a value of the wrong type. */
  invalidSettingsPatch: apiError(
    'validation',
    'Unknown settings field or wrong value type.',
    'mock-req-validation-settings',
    false,
  ),
  /** The stream was cancelled before the server created the reply. */
  cancelledBeforeStart: apiError(
    'cancelled',
    'Cancelled before the response started.',
    'mock-req-cancelled-early',
    false,
  ),
  /** Sign-up or sign-in with a blank email or password. */
  invalidCredentials: apiError('validation', 'Email and password are required.', 'mock-req-validation-auth', false),
  /** Sending an attachment id this session never uploaded. */
  attachmentNotFound: apiError('not_found', 'Attachment not found.', 'mock-req-not-found-attachment', false),
  labExperimentNotFound: apiError('not_found', 'Experiment not found.', 'mock-req-not-found-experiment', false),
  labSuiteNotFound: apiError('not_found', 'Test suite not found.', 'mock-req-not-found-suite', false),
  /** A request that needs a signed-in user while signed out. */
  signedOut: apiError('unauthorized', 'Sign in to continue.', 'mock-req-unauthorized', false),
  /** A dev-only operation the configured backend does not support (e.g. preloading in http mode). */
  unsupported: apiError('validation', 'Not supported by this backend.', 'mock-req-unsupported', false),
} as const satisfies Readonly<Record<string, ApiError>>;

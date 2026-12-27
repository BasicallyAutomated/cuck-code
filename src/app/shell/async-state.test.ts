/**
 * The error body behind a failure, as pages show it. 2026-12-10: importing a project said only: an upload's refusal (thrown on the page as the worker's `ApiFailure`) lost the
 * server's reason, and the class name showed instead.
 */
import { describe, expect, it } from 'vitest';
import { ApiFailure } from '../../api/errors.ts';
import { ApiRequestError } from '../../api/index.ts';
import type { ApiErrorBody } from '../../api/contract/index.ts';
import { toApiErrorBody } from './async-state.ts';

const refusal: ApiErrorBody = {
  code: 'validation',
  message: 'Files can be up to 536870912 bytes.',
  retryable: false,
  requestId: 'req-1',
};

describe('toApiErrorBody', () => {
  it('keeps the server’s body for an upload’s refusal (ApiFailure)', () => {
    expect(toApiErrorBody(new ApiFailure(refusal))).toEqual(refusal);
  });

  it('keeps the body of a request error', () => {
    expect(toApiErrorBody(new ApiRequestError(refusal))).toEqual(refusal);
  });

  it('is unknown, with the class name, for anything else', () => {
    expect(toApiErrorBody(new TypeError('x'))).toMatchObject({ code: 'unknown', message: 'TypeError' });
  });
});

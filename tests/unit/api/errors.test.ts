/** Mapping every rejection a call can produce to the contract error body (src/api/errors.ts). */
import { describe, expect, it } from 'vitest';
import { ApiRequestError } from '../../../src/api/client.ts';
import { API_FAILURE_CODE, ApiFailure, isApiErrorBody, toApiErrorBody } from '../../../src/api/errors.ts';
import { RpcError } from '../../../src/workers/rpc/client.ts';

const body = { code: 'conflict', message: 'busy', retryable: false, requestId: 'r1' } as const;

describe('toApiErrorBody', () => {
  it('passes contract bodies through (ApiFailure, its RPC-reconstructed form, ApiRequestError)', () => {
    expect(toApiErrorBody(new ApiFailure(body))).toEqual(body);
    // What the client sees after the worker boundary: a plain RpcError carrying the body as data.
    expect(toApiErrorBody(new RpcError(API_FAILURE_CODE, 'busy', body))).toEqual(body);
    expect(toApiErrorBody(new ApiRequestError(body))).toEqual(body);
  });

  it('maps RPC runtime failures, distinguishing requests from streams for a dead worker', () => {
    const code = (error: unknown, context?: 'request' | 'stream') => toApiErrorBody(error, context);
    expect(code(new RpcError('cancelled', 'x'))).toMatchObject({ code: 'cancelled', retryable: false, requestId: '' });
    expect(code(new RpcError('disposed', 'x'))).toMatchObject({ code: 'cancelled' });
    expect(code(new RpcError('timeout', 'x'))).toMatchObject({ code: 'timeout', retryable: true });
    expect(code(new RpcError('worker-crashed', 'x'))).toMatchObject({ code: 'unavailable', retryable: true });
    expect(code(new RpcError('worker-crashed', 'x'), 'stream')).toMatchObject({ code: 'stream_interrupted' });
    expect(code(new RpcError('degraded', 'x'))).toMatchObject({ code: 'unavailable', retryable: false });
    expect(code(new RpcError('handler-error', 'x'))).toMatchObject({ code: 'unknown' });
    // An RpcError whose data is not a valid body is not trusted as one.
    expect(code(new RpcError(API_FAILURE_CODE, 'x', { code: 'teapot' }))).toMatchObject({ code: 'unknown' });
  });

  it('maps aborts and anything else', () => {
    expect(toApiErrorBody(new DOMException('gone', 'AbortError'))).toMatchObject({ code: 'cancelled' });
    expect(toApiErrorBody(new TypeError('boom'))).toMatchObject({ code: 'unknown', message: 'TypeError: boom' });
    expect(toApiErrorBody('weird')).toMatchObject({ code: 'unknown' });
  });

  it('isApiErrorBody checks every field', () => {
    expect(isApiErrorBody(body)).toBe(true);
    expect(isApiErrorBody({ ...body, retryable: 'no' })).toBe(false);
    expect(isApiErrorBody({ ...body, code: 'nope' })).toBe(false);
    expect(isApiErrorBody(null)).toBe(false);
  });
});

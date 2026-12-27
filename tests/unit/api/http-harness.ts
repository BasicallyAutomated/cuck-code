/**
 * Test helpers for HttpBackend specs (the shared tests/unit/api/http-backend.test.ts and each feature's own
 * tests/unit/features/<id>/api.test.ts): an HttpBackend over a scripted fetch, seen through the feature client
 * methods, with every call recorded.
 */
import { expect } from 'vitest';
import type { ApiError } from '../../../src/api/contract/index.ts';
import { ApiFailure } from '../../../src/api/errors.ts';
import { HttpBackend } from '../../../src/api/worker/http-backend.ts';
import { createMockDataset } from '../../../src/mocks/index.ts';
import type { DeltaPortMessage } from '../../../src/workers/markdown/protocol.ts';
import { withClient } from './backend-client.ts';

export const BASE = 'https://api.example.test/prefix/';
/** The mock dataset: realistic bodies to answer with. */
export const data = createMockDataset(1);

export interface Call {
  readonly url: URL;
  readonly init: RequestInit;
}

export type Responder = (call: Call) => Response | Promise<Response>;

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

/** An HttpBackend whose fetch answers with `responder`; `calls` and `deltas` record what it did. */
export function setup(responder: Responder) {
  const calls: Call[] = [];
  const deltas: DeltaPortMessage[] = [];
  const backend = withClient(
    new HttpBackend({
      baseUrl: BASE,
      deltaSink: (message) => deltas.push(message),
      fetch: (url, init) => {
        calls.push({ url, init });
        return Promise.resolve(responder({ url, init }));
      },
    }),
  );
  return { backend, calls, deltas };
}

export const ctx = (signal = new AbortController().signal) => ({ signal });

/** The ApiFailure body a promise rejects with (fails the test when it resolves). */
export async function failure(promise: Promise<unknown>): Promise<ApiError['error']> {
  const error: unknown = await promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ApiFailure);
  return (error as ApiFailure).body;
}

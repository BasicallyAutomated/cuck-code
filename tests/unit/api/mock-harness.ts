/**
 * Test helpers for MockBackend specs (the shared tests/unit/api/mock-backend.test.ts and each feature's own
 * tests/unit/features/<id>/api.test.ts): a backend with a scenario, the dataset it serves, and small helpers
 * for paging and failures. Call `disposeMockBackends()` in an `afterEach`.
 */
import { expect } from 'vitest';
import type { ApiError, CursorPage, PageQuery } from '../../../src/api/contract/index.ts';
import { ApiFailure } from '../../../src/api/errors.ts';
import { MockBackend, type MockBackendOptions } from '../../../src/api/worker/mock-backend.ts';
import { createMockDataset } from '../../../src/mocks/index.ts';
import { resolvePlaceholders } from '../../../src/mocks/placeholders.ts';
import { DEFAULT_SCENARIO, parseMockScenario } from '../../../src/mocks/scenario.ts';
import { withClient, type BackendClient } from './backend-client.ts';

export const APP = { appName: 'Brandname' };
export const SEED = 1;
/** The dataset every `backend()` serves (seed SEED). */
export const data = createMockDataset(SEED);
export const resolved = <T>(value: T): T => resolvePlaceholders(value, APP);
export const ctx = (signal = new AbortController().signal) => ({ signal });

const backends: MockBackend[] = [];

/** A MockBackend (no latency, the `?mock=` scenario `mock`) seen through the feature client methods. */
export function backend(
  overrides: Partial<MockBackendOptions> & { readonly mock?: string } = {},
): BackendClient<MockBackend> {
  const { mock, ...options } = overrides;
  const instance = new MockBackend({
    scenario: mock === undefined ? DEFAULT_SCENARIO : parseMockScenario(mock).scenario,
    seed: SEED,
    latencyScale: 0,
    placeholders: APP,
    ...options,
  });
  backends.push(instance);
  return withClient(instance);
}

/** Disposes every backend created since the last call. */
export function disposeMockBackends(): void {
  for (const instance of backends.splice(0)) instance.dispose();
}

/** Walks a paged endpoint from the newest page back to the oldest; returns every item in order. */
export async function walk<T>(fetchPage: (query: PageQuery) => Promise<CursorPage<T>>, limit = 17): Promise<T[]> {
  const out: T[] = [];
  let page = await fetchPage({ limit });
  out.unshift(...page.data);
  while (page.prevCursor !== null) {
    page = await fetchPage({ limit, before: page.prevCursor });
    out.unshift(...page.data);
  }
  return out;
}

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

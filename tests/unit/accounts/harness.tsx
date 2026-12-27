/**
 * Test helpers for the accounts sections (src/app/accounts): an ApiClient answering only the methods a test gives
 * (anything else rejects, and `subscribe` delivers nothing), the section rendered in the app's providers, a refusal
 * as the client raises it, and the state a StateView region shows.
 */
import { QueryClient } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import type { ApiErrorCode, Session } from '../../../src/api/contract/index.ts';
import { ApiRequestError, type ApiClient } from '../../../src/api/index.ts';
import { createTestServices, TestProviders } from '../shell/harness.tsx';

export const ME = { id: 'user-001', displayName: 'Robin Ashby', email: 'robin.ashby@example.com' } as const;

export const sessionOf = (admin: boolean): Session => ({
  user: { ...ME, emailVerified: true, admin },
  expiresAt: '2026-12-31T00:00:00.000Z',
});

/** An ApiClient with only `methods` (each a vi.fn the test can read). */
export function fakeApi<M extends Record<string, (...args: never[]) => Promise<unknown>>>(methods: M) {
  const spies = Object.fromEntries(Object.entries(methods).map(([name, method]) => [name, vi.fn(method)])) as {
    [K in keyof M]: ReturnType<typeof vi.fn<M[K]>>;
  };
  const api = new Proxy({} as ApiClient, {
    get: (_target, property) => {
      if (typeof property === 'string' && property in spies) return spies[property];
      if (property === 'subscribe') return () => () => undefined;
      return () => Promise.reject(new Error(`unexpected call: ${String(property)}`));
    },
  });
  return { api, spies };
}

/** A refusal as the API client raises it. */
export const refusal = (code: ApiErrorCode): ApiRequestError =>
  new ApiRequestError({ code, message: code, retryable: false, requestId: `req-${code}` });

/** Never answers (the loading state). */
export const never = <T,>(): Promise<T> => new Promise<T>(() => undefined);

export function renderWith(node: ReactNode, api: ApiClient) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<TestProviders services={createTestServices({ api, queryClient })}>{node}</TestProviders>);
}

/** The state a StateView region named `label` shows (`loading`, `error`, `empty` or `success`). */
export const regionState = (label: string): string | null =>
  screen.getByRole('region', { name: label }).getAttribute('data-state');

/** The input labelled `label` (its label starts with it; a required mark may follow; a dialog's title may too). */
export const field = (label: string): HTMLElement => {
  const pattern = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, (special) => `\\${special}`)}`);
  const input = screen.getAllByLabelText(pattern).find((element) => element.tagName === 'INPUT');
  if (input === undefined) throw new Error(`no field labelled ${label}`);
  return input;
};

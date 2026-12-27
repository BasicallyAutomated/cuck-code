/**
 * The engine not answering (src/app/server-access/engine-reconnect.ts, 2026-11-25): a query failing `engine_unreachable`
 * shows the "Reconnecting to Cuck Code…" banner (not a full-page error), `GET /v1/status` is polled with backoff
 * (1, 2, 4, 8 s, capped at 10 s, `Retry-After` honoured), and when it answers every failed query is fetched again and
 * the panels clear. Negative control: without the poll (tests/unit/code/engine-reconnect-mutants.sh) the panel stays.
 */
import { QueryClient, useQuery } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);
import { ApiRequestError } from '../../../src/api/client.ts';
import type { ApiClient } from '../../../src/api/index.ts';
import { reconnectDelayMs } from '../../../src/app/server-access/engine-reconnect.ts';
import { ServerAccessGate } from '../../../src/app/server-access/ServerAccessGate.tsx';
import { t } from '../../../src/copy/index.ts';
import { createFakePlatform, createTestServices, TestProviders } from '../shell/harness.tsx';

const down = () => new ApiRequestError({ code: 'engine_unreachable', message: 'x', retryable: true, requestId: '' });

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Panel({ alive }: { readonly alive: { value: boolean } }) {
  const query = useQuery({
    queryKey: ['panel'],
    queryFn: () => (alive.value ? Promise.resolve('Projects ready') : Promise.reject(down())),
    retry: false,
  });
  return <p>{query.isError ? 'Projects could not load' : (query.data ?? 'loading')}</p>;
}

function setup(statuses: (() => Promise<unknown>)[]) {
  const alive = { value: false };
  const getServiceStatus = vi.fn(() => {
    const next = statuses.shift();
    if (next === undefined) return Promise.resolve({});
    return next();
  });
  const api = new Proxy({} as ApiClient, {
    get: (_t, property) => (property === 'getServiceStatus' ? getServiceStatus : () => Promise.reject(down())),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <TestProviders services={createTestServices({ platform: createFakePlatform(), api, queryClient })}>
      <ServerAccessGate>
        <Panel alive={alive} />
      </ServerAccessGate>
    </TestProviders>,
  );
  return { alive, getServiceStatus };
}

describe('the engine not answering', () => {
  it('backs off 1, 2, 4, 8 s, then 10 s, and a Retry-After longer than that wins', () => {
    expect([0, 1, 2, 3, 4, 9].map((n) => reconnectDelayMs(n))).toEqual([1000, 2000, 4000, 8000, 10_000, 10_000]);
    expect(reconnectDelayMs(0, 30_000)).toBe(30_000);
    expect(reconnectDelayMs(4, 2000)).toBe(10_000);
  });

  it('shows a banner, polls, then refetches the failed queries and clears the panel', async () => {
    const refused = () => Promise.reject(down());
    const { alive, getServiceStatus } = setup([refused, refused]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText(t('localMode.server.access.reconnecting.title'))).toBeTruthy();
    expect(screen.getByText('Projects could not load')).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(getServiceStatus).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(getServiceStatus).toHaveBeenCalledTimes(1); // the next wait is 2 s
    alive.value = true; // the engine is back: the third poll answers
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100);
    });
    expect(getServiceStatus).toHaveBeenCalledTimes(3);
    expect(screen.queryByText(t('localMode.server.access.reconnecting.title'))).toBeNull();
    expect(screen.getByText('Projects ready')).toBeTruthy();
  });
});

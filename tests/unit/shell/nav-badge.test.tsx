/**
 * A manifest's `nav.badge` (FeatureNavBadge): the shell reads the count from the feature's query, shows it only when
 * positive, refetches it on a matching realtime change (and a resync), and makes no request without a badge.
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineNavBadge } from '../../../src/app/features/manifest.ts';
import { useNavBadge } from '../../../src/app/shell/nav-badge.ts';
import { createFakeApi, createTestServices, TestProviders, withApiEvents } from './harness.tsx';

afterEach(cleanup);

function setup(counts: readonly number[]) {
  let call = 0;
  const load = vi.fn(() => Promise.resolve({ unread: counts[Math.min(call++, counts.length - 1)] ?? 0 }));
  const { api, emit } = withApiEvents(createFakeApi({}));
  const services = createTestServices({ api });
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <TestProviders services={services}>{children}</TestProviders>
  );
  const badge = defineNavBadge<{ readonly unread: number }>({
    queryKey: ['test', 'badge'],
    load,
    count: (data) => data.unread,
    refetchOn: (resource) => resource.startsWith('mail-'),
  });
  return { load, emit, wrapper, badge };
}

describe('a nav badge', () => {
  it('shows a positive count, and refetches on a matching change or a resync only', async () => {
    const { load, emit, wrapper, badge } = setup([3, 0, 5]);
    const { result } = renderHook(() => useNavBadge(badge), { wrapper });
    await waitFor(() => {
      expect(result.current).toBe(3);
    });
    act(() => {
      emit({ type: 'resource.changed', resource: 'project:p1' });
    });
    expect(load).toHaveBeenCalledOnce();
    act(() => {
      emit({ type: 'resource.changed', resource: 'mail-mailboxes' });
    });
    await waitFor(() => {
      expect(result.current).toBeUndefined();
    });
    act(() => {
      emit({ type: 'realtime.resync' });
    });
    await waitFor(() => {
      expect(result.current).toBe(5);
    });
  });

  it('asks for nothing without a badge', () => {
    const { load, wrapper } = setup([1]);
    const { result } = renderHook(() => useNavBadge(undefined), { wrapper });
    expect(result.current).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
  });
});

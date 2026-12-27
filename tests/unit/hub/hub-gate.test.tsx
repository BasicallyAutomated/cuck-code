/**
 * The hub page's sign-in state (src/app/server-access, the hub build): when the hub's sign-in has ended, "Sign in
 * again" asks the hub's page to renew it (the bridge) and fetches again in place, never reloading (a reload would land
 * on the frame door, not on a sign-in form). Negative control: a refused renewal keeps the screen up and says so.
 */
import { useQuery } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);
import { ApiRequestError } from '../../../src/api/client.ts';
import { ServerAccessGate } from '../../../src/app/server-access/ServerAccessGate.tsx';
import { toAsyncState } from '../../../src/app/shell/async-state.ts';
import { t } from '../../../src/copy/index.ts';
import type { PlatformHub } from '../../../src/platform/index.ts';
import { StateView } from '@cuckcode/ui';
import { createFakePlatform, createTestServices, TestProviders } from '../shell/harness.tsx';

afterEach(cleanup);

const SIGNED_OUT = new ApiRequestError({
  code: 'signed_out',
  message: 'server-sign-in-needed',
  retryable: false,
  requestId: 'r-1',
});

/** A panel whose first fetch is refused (the hub's sign-in ended) and whose next one works. */
function Panel({ fetchPanel }: { readonly fetchPanel: () => Promise<string> }) {
  const query = useQuery({ queryKey: ['panel'], queryFn: fetchPanel, retry: false });
  return (
    <StateView state={toAsyncState(query, () => false)} label={t('localMode.server.title')}>
      {(data) => <p>{data}</p>}
    </StateView>
  );
}

function renderGate(renewed: boolean) {
  const reload = vi.fn();
  const refreshSession = vi.fn(() => Promise.resolve(renewed));
  const hub: PlatformHub = {
    apiBase: '/api/plugins/cuck/ui',
    csrfToken: () => null,
    refreshSession,
    pageLink: (path) => path,
    postPath: () => undefined,
    onPath: () => () => undefined,
    business: () => null,
    businessReady: () => Promise.resolve(),
    onBusiness: () => () => undefined,
    previewDoor: () => Promise.resolve({ ok: false, reason: 'unavailable' }),
  };
  let attempts = 0;
  const fetchPanel = (): Promise<string> => {
    attempts += 1;
    return attempts === 1 ? Promise.reject(SIGNED_OUT) : Promise.resolve('loaded');
  };
  render(
    <TestProviders services={createTestServices({ platform: createFakePlatform({ hub }) })}>
      <ServerAccessGate reload={reload}>
        <Panel fetchPanel={fetchPanel} />
      </ServerAccessGate>
    </TestProviders>,
  );
  return { reload, refreshSession };
}

describe('the hub page signed out', () => {
  it('Sign in again renews through the hub and fetches again, with no reload', async () => {
    const { reload, refreshSession } = renderGate(true);
    expect(await screen.findByText(t('localMode.server.access.hub.title'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('localMode.server.access.hub.action') }));
    expect(await screen.findByText('loaded')).toBeInTheDocument();
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it('negative control: a refused renewal stays on the screen and says so', async () => {
    const { reload, refreshSession } = renderGate(false);
    await userEvent.click(await screen.findByRole('button', { name: t('localMode.server.access.hub.action') }));
    await waitFor(() => {
      expect(screen.getByText(t('localMode.server.access.hub.refused'))).toBeInTheDocument();
    });
    expect(screen.queryByText('loaded')).toBeNull();
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });
});

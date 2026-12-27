/**
 * The app's sign-in state (src/app/server-access; report 2026-11-23: a desktop window linked to a server showed
 * on every panel after the server restarted and signed it out).
 *
 * The chain is the real one from the answer on: the relay's (or the LAN gateway's) bare answer goes through the
 * real HttpBackend (src/api/worker/http-backend.ts) to a contract error, which a panel's query fails with, and the
 * shell's gate then shows with Sign in again instead of the generic error:
 *  - a desktop window: Sign in again opens the password step with the pinned certificate, and connecting reloads;
 *  - a changed certificate, the address step with the address typed in;
 *  - a browser on the LAN page (the gateway's `password-required`): Sign in again reloads to the gateway's form;
 *  - the engine not answering is said as such, on the panel, and is no sign-in state.
 *
 * Mutants (tests/unit/code/server-access-mutants.sh): the worker reading the relay's answer by its status again, and
 * the gate never standing. Both are caught here.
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
import { ApiFailure } from '../../../src/api/errors.ts';
import { accessErrorOf } from '../../../src/api/worker/access-errors.ts';
import { ServerAccessGate } from '../../../src/app/server-access/ServerAccessGate.tsx';
import { accessProblemOf } from '../../../src/app/server-access/server-access.ts';
import { toAsyncState } from '../../../src/app/shell/async-state.ts';
import { t } from '../../../src/copy/index.ts';
import type { PlatformLocalEngine, PlatformRemoteServer, RemoteServerStatus } from '../../../src/platform/index.ts';
import { StateView } from '@cuckcode/ui';
import { ctx, json, setup } from '../api/http-harness.ts';
import { createFakePlatform, createTestServices, TestProviders } from '../shell/harness.tsx';

afterEach(cleanup);

const HEX = 'ca6db9068d414d52c6ce9380bcc28f569ad8c6d22d935f7043f2b6c536688938';
const URL = 'https://192.0.2.6:47800';

/** What a panel's query fails with when its request got `answer`: the HttpBackend's failure, as the facade hands it. */
async function failureFor(answer: () => Response): Promise<ApiRequestError> {
  const reason: unknown = await setup(answer)
    .backend.getSettings(ctx())
    .then(
      () => new Error('expected a rejection'),
      (error: unknown) => error,
    );
  if (!(reason instanceof ApiFailure)) throw new Error('not an ApiFailure');
  return new ApiRequestError(reason.body);
}

/** A panel like every page's: one query, rendered through StateView. */
function Panel({ error }: { readonly error: ApiRequestError }) {
  const query = useQuery({ queryKey: ['panel'], queryFn: () => Promise.reject(error), retry: false });
  return (
    <StateView state={toAsyncState(query, () => undefined)} label={t('localMode.server.title')}>
      {() => null}
    </StateView>
  );
}

function fakeServer(status: RemoteServerStatus) {
  return {
    status: vi.fn(() => Promise.resolve(status)),
    probe: vi.fn<PlatformRemoteServer['probe']>(() => Promise.resolve({ url: URL, fingerprint: HEX })),
    connect: vi.fn<PlatformRemoteServer['connect']>(() => Promise.resolve()),
    disconnect: vi.fn(() => Promise.resolve()),
  } satisfies PlatformRemoteServer;
}

function renderApp(error: ApiRequestError, server?: PlatformRemoteServer) {
  const reload = vi.fn();
  const localEngine: PlatformLocalEngine | undefined = server
    ? { endpoint: () => Promise.reject(new Error('unused')), lan: () => Promise.reject(new Error('unused')), server }
    : undefined;
  render(
    <TestProviders services={createTestServices({ platform: createFakePlatform(localEngine ? { localEngine } : {}) })}>
      <ServerAccessGate reload={reload}>
        <Panel error={error} />
      </ServerAccessGate>
    </TestProviders>,
  );
  return reload;
}

describe('the relay and gateway answers, as contract errors', () => {
  it('reads each bare code as what it means, and leaves anything else to the status', async () => {
    expect((await failureFor(() => json({ error: 'server-sign-in-needed' }, 503))).body).toMatchObject({
      code: 'signed_out',
      retryable: false,
    });
    expect((await failureFor(() => json({ error: 'password-required' }, 401))).body.code).toBe('signed_out');
    expect((await failureFor(() => json({ error: 'server-certificate-changed' }, 502))).body).toMatchObject({
      code: 'certificate_changed',
      retryable: false,
    });
    expect((await failureFor(() => json({ error: 'engine-unavailable' }, 502))).body).toMatchObject({
      code: 'engine_unreachable',
      retryable: true,
    });
    // Anything else: as before, the status decides.
    expect((await failureFor(() => json({ error: 'something-else' }, 503))).body.code).toBe('unavailable');
    expect(accessErrorOf({ error: 'toString' })).toBeNull();
    expect(accessErrorOf('server-sign-in-needed')).toBeNull();
  });

  it('only a sign-out and a changed certificate are access problems', async () => {
    expect(accessProblemOf(await failureFor(() => json({ error: 'server-sign-in-needed' }, 503)))).toBe('signed-out');
    expect(accessProblemOf(await failureFor(() => json({ error: 'server-certificate-changed' }, 502)))).toBe(
      'certificate-changed',
    );
    expect(accessProblemOf(await failureFor(() => json({ error: 'engine-unavailable' }, 502)))).toBeNull();
    expect(accessProblemOf(null)).toBeNull();
  });
});

describe('the sign-in state', () => {
  it('a desktop window the server signed out: "Signed out of <server>", then the password step and a reload', async () => {
    const server = fakeServer({ mode: 'server', url: URL, fingerprint: HEX, state: 'signed-out' });
    const reload = renderApp(await failureFor(() => json({ error: 'server-sign-in-needed' }, 503)), server);
    expect(
      await screen.findByRole('heading', { name: t('localMode.server.access.signedOut.title', { server: URL }) }),
    ).toBeTruthy();
    expect(screen.queryByText(t('errors.code.unavailable'))).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: t('localMode.server.access.signedOut.action') }));
    await userEvent.type(
      await screen.findByLabelText(t('localMode.server.dialog.password'), { exact: false }),
      'the-password',
    );
    await userEvent.click(screen.getByRole('button', { name: t('localMode.server.dialog.submit') }));
    await waitFor(() => {
      expect(server.connect).toHaveBeenCalledWith(URL, HEX, 'the-password');
    });
    // The pinned certificate is kept: nothing was probed again.
    expect(server.probe).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(reload).toHaveBeenCalledTimes(1);
    });
  });

  it('a changed certificate says so and opens the address step with the address typed in', async () => {
    const server = fakeServer({ mode: 'server', url: URL, fingerprint: HEX, state: 'pin-mismatch' });
    renderApp(await failureFor(() => json({ error: 'server-certificate-changed' }, 502)), server);
    expect(
      await screen.findByRole('heading', {
        name: t('localMode.server.access.certificateChanged.title', { server: URL }),
      }),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: t('localMode.server.access.certificateChanged.action') }));
    expect(await screen.findByDisplayValue(URL)).toBeTruthy();
    expect(server.connect).not.toHaveBeenCalled();
  });

  it('a browser on the LAN page whose sign-in ended: Sign in again reloads to the gateway’s form', async () => {
    const reload = renderApp(await failureFor(() => json({ error: 'password-required' }, 401)));
    expect(
      await screen.findByRole('heading', {
        name: t('localMode.server.access.signedOut.title', { server: window.location.host }),
      }),
    ).toBeTruthy();
    expect(screen.queryByText(t('errors.code.unauthorized'))).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: t('localMode.server.access.signedOut.action') }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('an engine that does not answer is said on the panel, with no sign-in state', async () => {
    renderApp(await failureFor(() => json({ error: 'engine-unavailable' }, 502)));
    expect(await screen.findByText(t('errors.code.engine_unreachable'))).toBeTruthy();
    expect(screen.queryByRole('button', { name: t('localMode.server.access.signedOut.action') })).toBeNull();
  });
});

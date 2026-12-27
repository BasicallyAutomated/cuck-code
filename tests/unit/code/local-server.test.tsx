/**
 * Settings › Where this window works (docs/recipes/connect-the-desktop-app-to-a-server.md) over a fake
 * `Platform.localEngine.server`: it says which one the window is on; connecting reads the server's certificate first
 * (nothing is sent to it), shows the fingerprint to compare, and sends the password only on "They match"; a wrong
 * password stays on the password, a changed certificate goes back to the address; a server that signed the window
 * out offers "Sign in again" with the pinned fingerprint; going back to this computer asks first; and the window
 * reloads after each switch (the engine it talks to changed). Plus the pure helpers.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);
import { ServerSection } from '../../../src/app/code/local/ServerSection.tsx';
import {
  afterConnectError,
  formatFingerprint,
  remoteErrorOf,
  serverActions,
  stateKey,
} from '../../../src/app/code/local/server-choice.ts';
import { SHELL_SETTINGS_SECTIONS } from '../../../src/app/shell/settings-sections.ts';
import { t } from '../../../src/copy/index.ts';
import type { PlatformLocalEngine, PlatformRemoteServer, RemoteServerStatus } from '../../../src/platform/index.ts';
import { parseRemoteStatus } from '../../../src/platform/tauri/remote-server.ts';
import { createFakePlatform, createTestServices, TestProviders } from '../shell/harness.tsx';

afterEach(cleanup);

const HEX = 'ca6db9068d414d52c6ce9380bcc28f569ad8c6d22d935f7043f2b6c536688938';
const SHOWN = 'CA:6D:B9:06:8D:41:4D:52:C6:CE:93:80:BC:C2:8F:56:9A:D8:C6:D2:2D:93:5F:70:43:F2:B6:C5:36:68:89:38';
const URL = 'https://192.0.2.6:47800';

function fakeServer(initial: RemoteServerStatus = { mode: 'local' }) {
  let current = initial;
  const server = {
    status: vi.fn(() => Promise.resolve(current)),
    probe: vi.fn<PlatformRemoteServer['probe']>(() => Promise.resolve({ url: URL, fingerprint: HEX })),
    connect: vi.fn<PlatformRemoteServer['connect']>((url, fingerprint) => {
      current = { mode: 'server', url, fingerprint, state: 'connecting' };
      return Promise.resolve();
    }),
    disconnect: vi.fn(() => {
      current = { mode: 'local' };
      return Promise.resolve();
    }),
  } satisfies PlatformRemoteServer;
  return server;
}

function renderSection(server?: PlatformRemoteServer) {
  const reload = vi.fn();
  const localEngine: PlatformLocalEngine | undefined = server
    ? { endpoint: () => Promise.reject(new Error('unused')), lan: () => Promise.reject(new Error('unused')), server }
    : undefined;
  render(
    <TestProviders services={createTestServices({ platform: createFakePlatform(localEngine ? { localEngine } : {}) })}>
      <ServerSection reload={reload} />
    </TestProviders>,
  );
  return reload;
}

describe('the server choice helpers', () => {
  it('shows a fingerprint as certificate viewers do', () => {
    expect(formatFingerprint(HEX)).toBe(SHOWN);
    expect(formatFingerprint(SHOWN)).toBe(SHOWN);
    expect(formatFingerprint('not hex')).toBe('not hex');
  });

  it('reads a known code, and anything else is failed', () => {
    expect(remoteErrorOf(new Error('pin-mismatch'))).toBe('pin-mismatch');
    expect(remoteErrorOf('locked')).toBe('locked');
    expect(remoteErrorOf(new Error('something else'))).toBe('failed');
    expect(remoteErrorOf(undefined)).toBe('failed');
  });

  it('offers the actions that fit the status', () => {
    expect(serverActions({ mode: 'local' })).toEqual(['connect']);
    const on = { mode: 'server', url: URL, fingerprint: HEX } as const;
    expect(serverActions({ ...on, state: 'ready' })).toEqual(['connect-other', 'use-this-computer']);
    expect(serverActions({ ...on, state: 'signed-out' })).toEqual([
      'sign-in-again',
      'connect-other',
      'use-this-computer',
    ]);
    expect(stateKey('pin-mismatch')).toBe('pinMismatch');
    expect(stateKey('signed-out')).toBe('signedOut');
    expect(stateKey('ready')).toBe('ready');
  });

  it('a changed certificate starts again from the address; a wrong password does not', () => {
    expect(afterConnectError('pin-mismatch')).toBe('address');
    expect(afterConnectError('not-a-server')).toBe('address');
    expect(afterConnectError('wrong-password')).toBe('password');
    expect(afterConnectError('locked')).toBe('password');
  });

  it('accepts only a well-formed status from Rust', () => {
    expect(parseRemoteStatus({ mode: 'local' })).toEqual({ mode: 'local' });
    expect(parseRemoteStatus({ mode: 'server', url: URL, fingerprint: HEX, state: 'ready' })).toEqual({
      mode: 'server',
      url: URL,
      fingerprint: HEX,
      state: 'ready',
    });
    for (const bad of [
      null,
      {},
      { mode: 'server', url: 'http://x', fingerprint: HEX, state: 'ready' },
      { mode: 'server', url: URL, fingerprint: 'x', state: 'ready' },
      { mode: 'server', url: URL, fingerprint: HEX, state: 'odd' },
    ]) {
      expect(() => parseRemoteStatus(bad)).toThrow('failed');
    }
  });
});

describe('Settings › Where this window works', () => {
  it('is contributed to the settings dialog, before the folders', () => {
    const ids = SHELL_SETTINGS_SECTIONS.map((section) => section.id);
    expect(ids).toContain('shell-local-server');
    expect(ids.indexOf('shell-local-server')).toBeLessThan(ids.indexOf('shell-local-folders'));
  });

  it('says it is a desktop feature on the web', () => {
    renderSection();
    expect(screen.getByText(t('localMode.server.notHere'))).toBeTruthy();
  });

  it('says the window works on this computer by default', async () => {
    renderSection(fakeServer());
    expect(await screen.findByText(t('localMode.server.onThisComputer'))).toBeTruthy();
    expect(screen.getByRole('button', { name: t('localMode.server.connect') })).toBeTruthy();
  });

  it('connects: the certificate first, then the password, only when the person says they match', async () => {
    const server = fakeServer();
    const reload = renderSection(server);
    await userEvent.click(await screen.findByRole('button', { name: t('localMode.server.connect') }));
    await userEvent.type(
      await screen.findByLabelText(t('localMode.server.dialog.address'), { exact: false }),
      '192.0.2.6:47800',
    );
    await userEvent.click(screen.getByRole('button', { name: t('localMode.server.dialog.check') }));
    expect(server.probe).toHaveBeenCalledWith('192.0.2.6:47800');
    // The fingerprint to compare is on screen; nothing has been sent but the probe.
    expect(await screen.findByDisplayValue(SHOWN)).toBeTruthy();
    expect(server.connect).not.toHaveBeenCalled();
    await userEvent.type(
      await screen.findByLabelText(t('localMode.server.dialog.password'), { exact: false }),
      'the password',
    );
    await userEvent.click(screen.getByRole('button', { name: t('localMode.server.dialog.submit') }));
    await waitFor(() => {
      expect(server.connect).toHaveBeenCalledWith(URL, HEX, 'the password');
    });
    await waitFor(() => {
      expect(reload).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps a wrong password on the password, and sends a changed certificate back to the address', async () => {
    const server = fakeServer();
    server.connect.mockRejectedValueOnce(new Error('wrong-password')).mockRejectedValueOnce(new Error('pin-mismatch'));
    const reload = renderSection(server);
    await userEvent.click(await screen.findByRole('button', { name: t('localMode.server.connect') }));
    await userEvent.type(
      await screen.findByLabelText(t('localMode.server.dialog.address'), { exact: false }),
      '192.0.2.6:47800',
    );
    await userEvent.click(screen.getByRole('button', { name: t('localMode.server.dialog.check') }));
    await userEvent.type(
      await screen.findByLabelText(t('localMode.server.dialog.password'), { exact: false }),
      'wrong',
    );
    await userEvent.click(screen.getByRole('button', { name: t('localMode.server.dialog.submit') }));
    expect((await screen.findAllByText(t('localMode.server.dialog.error.wrong-password'))).length).toBeGreaterThan(0);
    await userEvent.type(
      await screen.findByLabelText(t('localMode.server.dialog.password'), { exact: false }),
      'again',
    );
    await userEvent.click(screen.getByRole('button', { name: t('localMode.server.dialog.submit') }));
    expect((await screen.findAllByText(t('localMode.server.dialog.error.pin-mismatch'))).length).toBeGreaterThan(0);
    expect(await screen.findByLabelText(t('localMode.server.dialog.address'), { exact: false })).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });

  it('says why a probe failed (plain http is refused)', async () => {
    const server = fakeServer();
    server.probe.mockRejectedValueOnce(new Error('plain-http'));
    renderSection(server);
    await userEvent.click(await screen.findByRole('button', { name: t('localMode.server.connect') }));
    await userEvent.type(
      await screen.findByLabelText(t('localMode.server.dialog.address'), { exact: false }),
      'http://192.0.2.6:47800',
    );
    await userEvent.click(screen.getByRole('button', { name: t('localMode.server.dialog.check') }));
    expect((await screen.findAllByText(t('localMode.server.dialog.error.plain-http'))).length).toBeGreaterThan(0);
  });

  it('on a server: says which, shows its pinned certificate, and offers sign in again when signed out', async () => {
    const server = fakeServer({ mode: 'server', url: URL, fingerprint: HEX, state: 'signed-out' });
    const reload = renderSection(server);
    expect(await screen.findByText(t('localMode.server.onServer', { url: URL }))).toBeTruthy();
    expect(screen.getByText(t('localMode.server.state.signedOut'))).toBeTruthy();
    expect(screen.getByDisplayValue(SHOWN)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: t('localMode.server.signInAgain') }));
    await userEvent.type(
      await screen.findByLabelText(t('localMode.server.dialog.password'), { exact: false }),
      'the password',
    );
    await userEvent.click(screen.getByRole('button', { name: t('localMode.server.dialog.submit') }));
    // The pinned fingerprint, not a fresh probe: a changed certificate is refused, never re-accepted here.
    await waitFor(() => {
      expect(server.connect).toHaveBeenCalledWith(URL, HEX, 'the password');
    });
    expect(server.probe).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(reload).toHaveBeenCalledTimes(1);
    });
  });

  it('says a changed certificate is refused', async () => {
    renderSection(fakeServer({ mode: 'server', url: URL, fingerprint: HEX, state: 'pin-mismatch' }));
    expect(await screen.findByText(t('localMode.server.state.pinMismatch'))).toBeTruthy();
  });

  it('goes back to this computer only after asking, then reloads', async () => {
    const server = fakeServer({ mode: 'server', url: URL, fingerprint: HEX, state: 'ready' });
    const reload = renderSection(server);
    await userEvent.click(await screen.findByRole('button', { name: t('localMode.server.useThisComputer') }));
    await userEvent.click(await screen.findByRole('button', { name: t('localMode.server.disconnectConfirm.cancel') }));
    expect(server.disconnect).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: t('localMode.server.useThisComputer') }));
    await userEvent.click(await screen.findByRole('button', { name: t('localMode.server.disconnectConfirm.confirm') }));
    await waitFor(() => {
      expect(server.disconnect).toHaveBeenCalledTimes(1);
      expect(reload).toHaveBeenCalledTimes(1);
    });
  });
});

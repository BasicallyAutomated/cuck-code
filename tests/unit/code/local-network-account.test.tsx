/**
 * Settings › Open on my network once the page signs in by the admin account (accounts plan, phase 1c): it says the
 * password is the account's, offers to change it (the admin's reset from the desktop), and never offers to remove
 * it, since an account always has one. Control: the page's own password (set here) still offers removal.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);
import { NetworkSection } from '../../../src/app/code/local/NetworkSection.tsx';
import { t } from '../../../src/copy/index.ts';
import { LAN_STATUS_MOCKS } from '../../../src/mocks/local-network.mock.ts';
import type { LanStatus, PlatformLocalEngine } from '../../../src/platform/index.ts';
import { createFakePlatform, createTestServices, TestProviders } from '../shell/harness.tsx';

afterEach(cleanup);

function renderWith(status: LanStatus) {
  const localEngine = {
    endpoint: () => Promise.reject(new Error('unused')),
    lan: () => Promise.resolve(status),
  } satisfies PlatformLocalEngine;
  render(
    <TestProviders services={createTestServices({ platform: createFakePlatform({ localEngine }) })}>
      <NetworkSection />
    </TestProviders>,
  );
}

describe('Settings › Open on my network, by account', () => {
  it('says the password is the account’s, lets it be changed, and never offers to remove it', async () => {
    renderWith(LAN_STATUS_MOCKS.byAccount);
    expect(await screen.findByText(t('localMode.network.passwordSource.account'))).toBeTruthy();
    expect(screen.getByRole('button', { name: t('localMode.network.changePassword') })).toBeTruthy();
    expect(screen.queryByRole('button', { name: t('localMode.network.removePassword') })).toBeNull();
  });

  it('control: the page’s own password still offers removal', async () => {
    renderWith(LAN_STATUS_MOCKS.onWithPassword);
    expect(await screen.findByRole('button', { name: t('localMode.network.removePassword') })).toBeTruthy();
  });
});

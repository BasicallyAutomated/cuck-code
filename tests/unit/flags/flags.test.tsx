/**
 * Remote flags (capability `flags.remote` on): the server's answer wins over the default and is remembered for
 * an offline start; a failed request falls back to the remembered answer, then the default; dev overrides win.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FLAGS } from '../../../config/flags.ts';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import type { FlagValues } from '../../../src/api/contract/index.ts';
import {
  clearFlagOverrides,
  resetFlagStoreForTests,
  resolveFlag,
  setFlagOverride,
} from '../../../src/app/flags/store.ts';
import { resetRememberedFlagsForTests, useFlag } from '../../../src/app/flags/use-flag.ts';
import { storageRemove } from '../../../src/lib/storage.ts';
import { createFakeApi, createTestServices, TestProviders } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { flags: { remote: true } }),
);

afterEach(() => {
  cleanup();
  clearFlagOverrides();
  storageRemove(STORAGE_KEYS.flags);
  storageRemove(STORAGE_KEYS.flagOverrides);
  resetFlagStoreForTests();
  resetRememberedFlagsForTests();
});

const answer = (flags: Readonly<Record<string, boolean>>): FlagValues => ({
  flags,
  subject: { userId: 'user-001', workspaceId: null },
});

function Probe() {
  return <output data-testid="flag">{String(useFlag('billing.annualPlans'))}</output>;
}

function renderProbe(getFlags: () => Promise<FlagValues>) {
  const api = createFakeApi({ getFlags: vi.fn(getFlags) });
  render(
    <TestProviders services={createTestServices({ api })}>
      <Probe />
    </TestProviders>,
  );
  return api;
}

describe('remote flags', () => {
  it('resolution order: override, server, remembered, default', () => {
    const name = 'billing.annualPlans';
    expect(resolveFlag(name, {})).toBe(FLAGS[name].default);
    expect(resolveFlag(name, { remembered: { [name]: false } })).toBe(false);
    expect(resolveFlag(name, { remembered: { [name]: false }, remote: { [name]: true } })).toBe(true);
    expect(resolveFlag(name, { remote: { [name]: true }, overrides: { [name]: false } })).toBe(false);
  });

  it('the server’s answer wins over the default and is remembered; unknown names are dropped', async () => {
    renderProbe(() => Promise.resolve(answer({ 'billing.annualPlans': false, 'someone.elses': true })));
    await waitFor(() => {
      expect(screen.getByTestId('flag')).toHaveTextContent('false');
    });
    cleanup();
    resetRememberedFlagsForTests();
    // Offline next time: the remembered answer.
    renderProbe(() => Promise.reject(new Error('offline')));
    expect(screen.getByTestId('flag')).toHaveTextContent('false');
  });

  it('a failed request without a remembered answer: the default', () => {
    renderProbe(() => Promise.reject(new Error('offline')));
    expect(screen.getByTestId('flag')).toHaveTextContent(String(FLAGS['billing.annualPlans'].default));
  });

  it('a dev override wins', async () => {
    renderProbe(() => Promise.resolve(answer({ 'billing.annualPlans': true })));
    setFlagOverride('billing.annualPlans', false);
    await waitFor(() => {
      expect(screen.getByTestId('flag')).toHaveTextContent('false');
    });
  });
});

/** The offline shell's update toast: "A new version is ready · Reload", which applies the waiting version. */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { announceShellUpdate, SHELL_CACHE_PARAM, shellCacheWanted } from '../../../src/app/offline/shell-cache.ts';
import { ShellUpdatePrompt } from '../../../src/app/offline/ShellUpdatePrompt.tsx';
import { t } from '../../../src/copy/index.ts';
import { createTestServices, TestProviders } from './harness.tsx';

// Pinned off: `shellCacheWanted` is checked against the switch's off value.
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { offline: { shellCache: false } }),
);

const toast = vi.hoisted(() => ({ show: vi.fn() }));
vi.mock('@cuckcode/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@cuckcode/ui')>()),
  useToast: () => toast,
}));

afterEach(cleanup);

/** The action of the last toast shown. */
function lastAction(): { label: string; onClick: () => void } | undefined {
  return (toast.show.mock.calls.at(-1)?.[0] as { action?: { label: string; onClick: () => void } } | undefined)?.action;
}

describe('ShellUpdatePrompt', () => {
  it('shows a waiting version (announced before or after it mounted); Reload applies it', () => {
    const before = vi.fn();
    announceShellUpdate(before);
    render(
      <TestProviders services={createTestServices()}>
        <ShellUpdatePrompt />
      </TestProviders>,
    );
    expect(toast.show).toHaveBeenCalledWith({
      title: t('shell.update.ready'),
      action: { label: t('shell.update.reload'), onClick: before },
    });
    lastAction()?.onClick();
    expect(before).toHaveBeenCalledOnce();

    const after = vi.fn();
    act(() => {
      announceShellUpdate(after);
    });
    lastAction()?.onClick();
    expect(after).toHaveBeenCalledOnce();
  });
});

describe('shellCacheWanted', () => {
  it('follows the switch (pinned off here), or `?shellCache` in dev and e2e builds', () => {
    expect(shellCacheWanted('')).toBe(false);
    expect(shellCacheWanted(`?${SHELL_CACHE_PARAM}`)).toBe(true);
    expect(shellCacheWanted('?mock=empty')).toBe(false);
  });
});

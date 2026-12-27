/**
 * A4e.5 (a): My AI accounts offers Replace key only on an API-key account. A Claude subscription row shows its kind and
 * the projects it runs, never a key hint, and has no Replace key (the server refuses it).
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { AccountsPanel } from '../../../../src/app/ai-accounts/AccountsPanel.tsx';
import { t } from '../../../../src/copy/index.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

const rowOf = async (title: string): Promise<HTMLElement> => {
  const row = (await screen.findByText(title)).closest('li');
  if (row === null) throw new Error(`no row for ${title}`);
  return row;
};

describe('My AI accounts: account kinds', () => {
  it('Replace key only on the api-key row; the subscription row shows its kind, no key hint', async () => {
    const apiHandle = createInProcessApiClient({
      scenario: { global: 'populated', endpoints: {} },
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    handles.push(apiHandle);
    render(
      <TestProviders services={createTestServices({ api: apiHandle.client, apiHandle })}>
        <AccountsPanel scope="person" />
      </TestProviders>,
    );
    const key = await rowOf('Personal Fireworks');
    const subscription = await rowOf('Precision Max');
    const replace = t('aiAccounts.accounts.replaceKey');
    expect(within(key).getByRole('button', { name: replace })).toBeInTheDocument();
    expect(within(subscription).queryByRole('button', { name: replace })).toBeNull();
    expect(within(subscription).getByText(t('aiAccounts.accounts.subscription.kind'))).toBeInTheDocument();
    expect(within(subscription).queryByText(/Key ending|Key stored/)).toBeNull();
    expect(await within(subscription).findByText(/tiny-math/)).toBeInTheDocument();
  });
});

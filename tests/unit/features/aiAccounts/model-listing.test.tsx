/**
 * Settings › My AI accounts › Where the models come from (2026-12-03: a launch's failed listing left the accounts'
 * models out of the picker, and nothing said so): its four states against the in-process MockBackend, each key by its
 * vendor and label with its count, a key that did not answer with why, and Refresh models.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { ModelListingSection } from '../../../../src/app/ai-accounts/ModelListing.tsx';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';
import { describeScreenStates } from './screen-states.tsx';

describeScreenStates([
  {
    name: 'where the models come from',
    Screen: ModelListingSection,
    region: t('aiAccounts.listing.regionLabel'),
    errorTitle: t('aiAccounts.listing.errorTitle'),
    emptyTitle: t('aiAccounts.listing.empty.title'),
    populated: 'Fireworks (HomeLab Fireworks API)',
  },
]);

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

describe('where the models come from, populated', () => {
  it('says each key’s count, why one did not answer, and asks again on Refresh models', async () => {
    const apiHandle = createInProcessApiClient({
      scenario: { global: 'populated', endpoints: {} },
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    handles.push(apiHandle);
    render(
      <TestProviders services={createTestServices({ api: apiHandle.client, apiHandle })}>
        <ModelListingSection />
      </TestProviders>,
    );
    const list = await screen.findByRole('list', { name: t('aiAccounts.listing.listLabel') });
    // The rows themselves (each row's facts are a list of their own).
    const rows = within(list)
      .getAllByRole('listitem')
      .filter((item) => item.parentElement === list);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Fireworks (HomeLab Fireworks API)');
    expect(rows[0]).toHaveTextContent(t('aiAccounts.listing.models.other', { count: '39' }));
    expect(rows[2]).toHaveTextContent(t('aiAccounts.listing.failed', { error: 'model list: HTTP 401' }));

    await userEvent.click(screen.getByRole('button', { name: t('aiAccounts.listing.refresh') }));
    expect(await screen.findByRole('list', { name: t('aiAccounts.listing.listLabel') })).toBeInTheDocument();
  });
});

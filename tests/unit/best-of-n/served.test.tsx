/**
 * The served Best-of-N panel (A5.9) over the mock backend (src/api/worker/mock/best-of-n.ts): the project's runs as
 * attempt cards, a pick sent to the api that comes back as the picked run, and the empty and error states.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient } from '../../../src/api/index.ts';
import { t } from '../../../src/copy/index.ts';
import { BestOfNRuns } from '../../../src/features/code/views/best-of-n/ServedBestOfN.tsx';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import {
  createFakeLayoutController,
  createFakePlatform,
  createTestServices,
  TestProviders,
} from '../shell/harness.tsx';

afterEach(cleanup);

type Scenario = Parameters<typeof createInProcessApiClient>[0]['scenario'];

function mount(scenario: Scenario) {
  const apiHandle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  const services = createTestServices({ api: apiHandle.client, apiHandle, platform: createFakePlatform() });
  render(
    <TestProviders services={services} layout={createFakeLayoutController('expanded')}>
      <BestOfNRuns projectId={SAMPLE_PROJECT_ID} />
    </TestProviders>,
  );
  return () => {
    apiHandle.dispose();
  };
}

describe('the served Best-of-N panel', () => {
  it('shows the project’s run and picks the recommended attempt through the api', async () => {
    const dispose = mount({ global: 'populated', endpoints: {} });
    expect(await screen.findByText('Make the parser handle nested lists')).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText(t('bestOfN.runStatus.awaiting_pick'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t('bestOfN.pickLabel', { name: 'Lean rewrite' }) }));
    await waitFor(() => {
      expect(screen.getByText(t('bestOfN.runStatus.picked'))).toBeTruthy();
    });
    expect(screen.queryAllByRole('button', { name: /Pick/ })).toHaveLength(0);
    dispose();
  });

  it('says so when there is no run, and when the runs cannot be loaded', async () => {
    const dispose = mount({ global: 'empty', endpoints: {} });
    expect(await screen.findByText(t('bestOfN.empty.title'))).toBeTruthy();
    dispose();
    cleanup();
    const again = mount({ global: 'populated', endpoints: { listBestOfNRuns: { variant: 'error' } } });
    expect(await screen.findByText(t('bestOfN.errorTitle'))).toBeTruthy();
    again();
  });
});

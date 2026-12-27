/**
 * The Acceptance panel (round two, A5.46) against the in-process mock backend (src/mocks/acceptance.mock.ts): its four
 * states; each item's state in words; a pending proposal answered with Accept adds its item as failing and closes it.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { AcceptanceList } from '../../../../src/features/code/views/acceptance/AcceptanceView.tsx';
import { SAMPLE_ACCEPTANCE } from '../../../../src/mocks/acceptance.mock.ts';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderWith(scenario: MockScenario) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  handles.push(handle);
  render(
    <TestProviders services={createTestServices({ api: handle.client, apiHandle: handle })}>
      <AcceptanceList projectId={SAMPLE_PROJECT_ID} />
    </TestProviders>,
  );
}

const region = () => screen.findByRole('region', { name: t('acceptance.regionLabel') });

describe('the Acceptance panel', () => {
  it('loading: a busy region', async () => {
    renderWith({ global: null, endpoints: { getCodeAcceptance: { variant: 'loading' } } });
    expect((await region()).getAttribute('aria-busy')).toBe('true');
  });

  it('error: says the list could not load', async () => {
    renderWith({ global: null, endpoints: { getCodeAcceptance: { variant: 'error' } } });
    expect(await screen.findByText(t('acceptance.errorTitle'))).toBeTruthy();
  });

  it('empty: says how to add a list', async () => {
    renderWith({ global: null, endpoints: { getCodeAcceptance: { variant: 'empty' } } });
    expect(await screen.findByText(t('acceptance.empty.title'))).toBeTruthy();
  });

  it('populated: counts, every state in words, and Accept adds the proposed item as failing', async () => {
    renderWith({ global: null, endpoints: {} });
    expect(await screen.findByText(t('acceptance.summary', { passing: '1', total: '5' }))).toBeTruthy();
    for (const item of SAMPLE_ACCEPTANCE.items) expect(screen.getByText(item.title)).toBeTruthy();
    for (const state of ['passing', 'failing', 'unverified', 'unapproved', 'missing'] as const)
      expect(screen.getAllByText(t(`acceptance.state.${state}`)).length).toBeGreaterThan(0);
    expect(screen.getByText(t('acceptance.enforced'))).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: t('acceptance.proposals.accept') }));
    await waitFor(() => {
      expect(screen.getByText('A lane quiet for 30 minutes is named')).toBeTruthy();
    });
    expect(await screen.findByText(t('acceptance.proposals.accepted'))).toBeTruthy();
    expect(screen.queryByRole('button', { name: t('acceptance.proposals.accept') })).toBeNull();
  });
});

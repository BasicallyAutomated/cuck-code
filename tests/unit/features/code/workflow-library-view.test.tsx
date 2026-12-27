/**
 * The Workflows tab's library parts (A4g.11, A4g.12, A4g.4, A4g.5) against the in-process mock backend
 * (src/mocks/workflows.mock.ts): the harnesses section's four states and a person accepting an agent's proposal, the
 * placement policies, and one workflow's parent with its diff, its description flags and its kit.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { HarnessesSection } from '../../../../src/features/code/views/harnesses/HarnessesSection.tsx';
import { ForkedFrom, KitSection, VersionFlags } from '../../../../src/features/code/views/workflows/LibraryParts.tsx';
import { PlacementSection } from '../../../../src/features/code/views/workflows/PlacementSection.tsx';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { SAMPLE_HARNESS_PROPOSAL, SAMPLE_POLICY, SAMPLE_WORKFLOW } from '../../../../src/mocks/workflows.mock.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

afterEach(() => {
  cleanup();
});

function renderWith(scenario: MockScenario, children: ReactNode) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  render(<TestProviders services={services}>{children}</TestProviders>);
}

const POPULATED: MockScenario = { global: 'populated', endpoints: {} };
const WORKFLOW = { ...SAMPLE_WORKFLOW, projectId: SAMPLE_PROJECT_ID };

describe('the harnesses section', () => {
  it('loading: a busy region', async () => {
    renderWith(
      { global: null, endpoints: { listCodeHarnesses: { variant: 'loading' } } },
      <HarnessesSection projectId={SAMPLE_PROJECT_ID} />,
    );
    const region = await screen.findByRole('region', { name: t('code.harnesses.listLabel') });
    expect(region.getAttribute('aria-busy')).toBe('true');
  });

  it('error and empty say so', async () => {
    renderWith(
      { global: null, endpoints: { listCodeHarnesses: { variant: 'error' } } },
      <HarnessesSection projectId={SAMPLE_PROJECT_ID} />,
    );
    expect(await screen.findByText(t('code.harnesses.error'))).toBeTruthy();
    cleanup();
    renderWith(
      { global: null, endpoints: { listCodeHarnesses: { variant: 'empty' } } },
      <HarnessesSection projectId={SAMPLE_PROJECT_ID} />,
    );
    expect(await screen.findByText(t('code.harnesses.empty'))).toBeTruthy();
  });

  it('populated: the proposal waits for a person, who accepts it', async () => {
    renderWith(POPULATED, <HarnessesSection projectId={SAMPLE_PROJECT_ID} />);
    expect((await screen.findAllByText(t('code.harnesses.status.proposed'))).length).toBeGreaterThan(0);
    expect(screen.getByText(t('code.harnesses.byAgent'))).toBeTruthy();
    const decide = await screen.findByRole('region', {
      name: t('code.harnesses.decideTitle', {
        name: SAMPLE_HARNESS_PROPOSAL.name,
        version: SAMPLE_HARNESS_PROPOSAL.version,
      }),
    });
    expect(within(decide).getByRole('button', { name: t('code.harnesses.reject') })).toBeTruthy();
    await userEvent.click(within(decide).getByRole('button', { name: t('code.harnesses.accept') }));
    expect(await screen.findByText(t('code.harnesses.accepted'))).toBeTruthy();
  });
});

describe('the placement policies', () => {
  it('lists each policy, its rules and the workflows that use it', async () => {
    renderWith(POPULATED, <PlacementSection projectId={SAMPLE_PROJECT_ID} />);
    expect(await screen.findByText(SAMPLE_POLICY.name)).toBeTruthy();
    expect(
      screen.getByText(t('code.workflows.placement.usedBy', { names: SAMPLE_POLICY.usedBy.join(', ') })),
    ).toBeTruthy();
  });
});

describe('one workflow’s library parts', () => {
  it('shows where it was forked from, and the difference on request', async () => {
    renderWith(POPULATED, <ForkedFrom workflow={WORKFLOW} />);
    expect(screen.getByText(t('code.workflows.forkedFrom', { name: 'fix-tests', version: 1 }))).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: t('code.workflows.showDiff') }));
    expect(await screen.findByText(t('code.workflows.diffSummary', { added: 1, removed: 1 }))).toBeTruthy();
  });

  it('flags what the description says the script does not have, and shows its kit', () => {
    renderWith(
      POPULATED,
      <>
        <VersionFlags workflow={WORKFLOW} />
        <KitSection workflow={WORKFLOW} />
      </>,
    );
    expect(screen.getByText(t('code.workflows.flagsTitle'))).toBeTruthy();
    expect(screen.getByText(t('code.workflows.flagCode.unknown-step'))).toBeTruthy();
    expect(screen.getByText(t('code.workflows.kitStatus.proven'))).toBeTruthy();
  });

  it('a workflow written here (no parent) shows no fork line', () => {
    renderWith(POPULATED, <ForkedFrom workflow={{ ...WORKFLOW, forkedFrom: null }} />);
    expect(screen.queryByRole('button', { name: t('code.workflows.showDiff') })).toBeNull();
  });
});

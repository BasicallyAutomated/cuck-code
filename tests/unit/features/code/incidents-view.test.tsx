/**
 * The Incidents panel's four states (A4b.9): loading, error, empty, and the list. The list offers one-click rollback
 * only where the server says it may (the alert on a deployed deploy); the health gate the runner already rolled back
 * and the deploy that dropped a column say why not, and the latter names the snapshot to restore by hand. A confirmed
 * click rolls back and the trail says who. Against the in-process mock backend (src/mocks/incidents.mock.ts).
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { IncidentsList } from '../../../../src/features/code/views/incidents/IncidentsView.tsx';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import { ALERTED_INCIDENT, DESTRUCTIVE_INCIDENT, GATE_INCIDENT } from '../../../../src/mocks/incidents.mock.ts';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

afterEach(() => {
  cleanup();
});

function renderWith(scenario: MockScenario) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  render(
    <TestProviders services={services}>
      <IncidentsList projectId={SAMPLE_PROJECT_ID} />
    </TestProviders>,
  );
  return handle;
}

const section = (title: string) => screen.findByRole('region', { name: title });

describe('the Incidents panel', () => {
  it('loading: a busy region, no incident yet', async () => {
    renderWith({ global: null, endpoints: { listCodeIncidents: { variant: 'loading' } } });
    const region = await screen.findByRole('region', { name: t('code.incidents.listLabel') });
    expect(region.getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByText(ALERTED_INCIDENT.title)).toBeNull();
  });

  it('error: says the incidents could not load', async () => {
    renderWith({ global: null, endpoints: { listCodeIncidents: { variant: 'error' } } });
    expect(await screen.findByText(t('code.incidents.errorTitle'))).toBeTruthy();
  });

  it('empty: says there are none', async () => {
    renderWith({ global: null, endpoints: { listCodeIncidents: { variant: 'empty' } } });
    expect(await screen.findByText(t('code.incidents.empty.title'))).toBeTruthy();
  });

  it('populated: rollback offered only where allowed, the refusals say why', async () => {
    renderWith({ global: 'populated', endpoints: {} });
    const alerted = await section(ALERTED_INCIDENT.title);
    expect(
      within(alerted).getByRole('button', { name: t('code.incidents.rollback', { version: 'v1.4.2' }) }),
    ).toBeTruthy();
    const gate = await section(GATE_INCIDENT.title);
    expect(within(gate).queryByRole('button', { name: /v1\.4\.2/ })).toBeNull();
    expect(within(gate).getByText(t('code.incidents.blocked.already_rolled_back'))).toBeTruthy();
    const destructive = await section(DESTRUCTIVE_INCIDENT.title);
    expect(within(destructive).queryByRole('button', { name: /v1\.3\.9/ })).toBeNull();
    expect(within(destructive).getByText(t('code.incidents.blocked.not_reversible'))).toBeTruthy();
    expect(within(destructive).getByText(new RegExp(DESTRUCTIVE_INCIDENT.snapshotPath ?? '\u0000'))).toBeTruthy();
  });

  it('a confirmed click rolls back, and the trail says who', async () => {
    renderWith({ global: 'populated', endpoints: {} });
    const alerted = await section(ALERTED_INCIDENT.title);
    await userEvent.click(
      within(alerted).getByRole('button', { name: t('code.incidents.rollback', { version: 'v1.4.2' }) }),
    );
    await userEvent.click(await screen.findByRole('button', { name: t('code.incidents.confirm.confirm') }));
    expect(await within(alerted).findByText(t('code.incidents.status.rolling_back'))).toBeTruthy();
    expect(within(alerted).getByText(t('code.incidents.action.rollback', { actor: 'You' }))).toBeTruthy();
  });
});

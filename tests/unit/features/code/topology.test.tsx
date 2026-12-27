/**
 * The topology view (A4.4) against the in-process mock backend (src/mocks/runs.mock.ts): its four states, the roles
 * in their start groups with their placement, address and edges (the unreachable one said), and the LIVE updates —
 * while a run is going the list is read again, so a role moving from starting to ready, and the run to passed, shows
 * without a reload; once it has ended nothing is polled.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { RunsTopology } from '../../../../src/features/code/views/topology/TopologyView.tsx';
import { MOCK_RUN_PROJECT } from '../../../../src/mocks/runs.mock.ts';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

afterEach(() => {
  cleanup();
});

function show(scenario: MockScenario) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  render(
    <TestProviders services={services}>
      <RunsTopology projectId={MOCK_RUN_PROJECT} />
    </TestProviders>,
  );
}

describe('the topology view', () => {
  it('loading: a busy region', async () => {
    show({ global: null, endpoints: { listRuns: { variant: 'loading' } } });
    const region = await screen.findByRole('region', { name: t('code.runs.region') });
    expect(region.getAttribute('aria-busy')).toBe('true');
  });

  it('error: says the runs could not load', async () => {
    show({ global: null, endpoints: { listRuns: { variant: 'error' } } });
    expect(await screen.findByText(t('code.runs.errorTitle'))).toBeTruthy();
  });

  it('empty: says what a run is', async () => {
    show({ global: null, endpoints: { listRuns: { variant: 'empty' } } });
    expect(await screen.findByText(t('code.runs.empty.title'))).toBeTruthy();
  });

  it('populated, live: groups, placements, addresses, the unreachable edge, then the update to passed', async () => {
    show({ global: 'populated', endpoints: {} });
    const first = await screen.findByRole('region', { name: t('code.runs.group', { order: 0 }) });
    const server = within(first).getByRole('listitem', { name: 'server' });
    expect(within(server).getByText(t('code.runs.placement.hub-sandbox'))).toBeTruthy();
    expect(within(server).getByText(t('code.runs.address', { address: '127.0.0.1:7000' }))).toBeTruthy();
    const second = screen.getByRole('region', { name: t('code.runs.group', { order: 1 }) });
    const clientB = within(second).getByRole('listitem', { name: 'client-b' });
    expect(within(clientB).getByText(t('code.runs.placement.worker-direct', { machine: 'vega' }))).toBeTruthy();
    expect(
      within(clientB).getByText(t('code.runs.unreachable', { provider: 'server', variable: 'SERVER_ADDR' })),
    ).toBeTruthy();
    expect(within(clientB).getByText(t('code.runs.roleState.starting'))).toBeTruthy();
    expect(screen.getByText(t('code.runs.live'))).toBeTruthy();
    // Live: the next reads move client-b to ready, then the run to passed (no reload, no click).
    expect(
      await within(clientB).findByText(t('code.runs.roleState.ready'), undefined, { timeout: 6_000 }),
    ).toBeTruthy();
    const passed = await screen.findAllByText(t('code.runs.state.passed'), undefined, { timeout: 6_000 });
    expect(passed.length).toBeGreaterThan(0);
    expect(screen.queryByText(t('code.runs.live'))).toBeNull();
    expect(screen.getByText(t('code.runs.artifact', { role: 'server', path: 'server.log' }))).toBeTruthy();
    expect(screen.getByText(t('code.runs.artifactMissing', { reason: 'not found' }))).toBeTruthy();
  }, 20_000);
});

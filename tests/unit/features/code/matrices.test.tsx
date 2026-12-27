/**
 * The topology view's network mode (A4.2) and its test matrices (A4.5) against the in-process mock backend
 * (src/mocks/runs.mock.ts, src/mocks/test-matrices.mock.ts): the run names its network and what it means, an edge
 * says over what it is reached, and the matrix section lists each cell with its state, where it was shot, how much
 * moved and why; the diff view shows the pictures; Accept makes a changed cell the last good version.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatrixBrowser, MatrixOs } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { RunsTopology } from '../../../../src/features/code/views/topology/TopologyView.tsx';
import { MOCK_RUN_PROJECT } from '../../../../src/mocks/runs.mock.ts';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const createObjectURL = vi.fn(() => 'blob:test/matrix');
const revokeObjectURL = vi.fn();

beforeEach(() => {
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const cellName = (browser: MatrixBrowser, os: MatrixOs, viewport: string, width: number, height: number): string =>
  t('code.matrices.target', {
    browser: t(`code.matrices.browser.${browser}`),
    os: t(`code.matrices.os.${os}`),
    viewport,
    width,
    height,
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

describe('network modes in the topology view', () => {
  it('names the run’s network, says what it means, and how each edge is reached', async () => {
    show({ global: 'populated', endpoints: {} });
    await screen.findByRole('region', { name: t('code.runs.group', { order: 0 }) });
    expect(screen.getByText(t('code.runs.network', { mode: t('code.runs.networkMode.lan') }))).toBeTruthy();
    expect(screen.getByText(t('code.runs.networkHelp.lan'))).toBeTruthy();
    const clientA = screen.getByRole('listitem', { name: 'client-a' });
    expect(
      within(clientA).getByText(
        t('code.runs.reachesVia', { provider: 'server', variable: 'SERVER_ADDR', via: t('code.runs.via.loopback') }),
      ),
    ).toBeTruthy();
    const clientB = screen.getByRole('listitem', { name: 'client-b' });
    expect(within(clientB).getByText(/choose the run network/)).toBeTruthy();
  });
});

describe('test matrices in the topology view', () => {
  it('empty: says what a matrix is', async () => {
    show({ global: null, endpoints: { listMatrices: { variant: 'empty' } } });
    expect(await screen.findByText(t('code.matrices.empty.title'))).toBeTruthy();
  });

  it('error: says the matrices could not load', async () => {
    show({ global: null, endpoints: { listMatrices: { variant: 'error' } } });
    expect(await screen.findByText(t('code.matrices.errorTitle'))).toBeTruthy();
  });

  it('populated: each cell’s state, machine, share moved and why; the rules; the diff view; Accept', async () => {
    show({ global: 'populated', endpoints: {} });
    const section = await screen.findByRole('region', { name: t('code.matrices.region') });
    const changed = await within(section).findByRole('listitem', {
      name: cellName('chromium', 'linux', 'desktop', 1280, 800),
    });
    expect(within(changed).getByText(t('code.matrices.cellState.changed'))).toBeTruthy();
    expect(within(changed).getByText(t('code.matrices.on', { machine: 'server host' }))).toBeTruthy();
    expect(within(changed).getByText(t('code.matrices.moved', { percent: '7.12', pixels: 410 }))).toBeTruthy();
    const unplaced = within(section).getByRole('listitem', { name: cellName('webkit', 'macos', 'desktop', 1280, 800) });
    expect(within(unplaced).getByText(/server host is not macos/)).toBeTruthy();
    expect(within(section).getByText(t('code.matrices.cellState.flaky'))).toBeTruthy();
    fireEvent.click(within(section).getByRole('button', { name: t('code.matrices.rules') }));
    expect(within(section).getByText(/taken once more on the same machine/)).toBeTruthy();
    fireEvent.click(
      within(changed).getByRole('button', { name: t('code.matrices.showDiff', { cell: 'chromium-linux-desktop' }) }),
    );
    expect(await within(changed).findByRole('img')).toBeTruthy();
    expect(createObjectURL).toHaveBeenCalled();
    fireEvent.click(within(changed).getByRole('button', { name: t('code.matrices.accept') }));
    expect(await within(changed).findByText(t('code.matrices.cellState.accepted'))).toBeTruthy();
  }, 20_000);
});

/**
 * Settings › Workers (L.18), over the mock backend: on, it says where workers connect and shows the certificate's
 * fingerprint and the exact pairing command with `--pin`; the LAN page open with no password shows the strong
 * recommendation; switching Accept workers off says every worker is refused (and the command goes away), on again
 * brings it back.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { WorkersSection } from '../../../src/app/code/local/WorkersSection.tsx';
import { SHELL_SETTINGS_SECTIONS } from '../../../src/app/shell/settings-sections.ts';
import { t } from '../../../src/copy/index.ts';
import { WORKER_GATEWAY_MOCK } from '../../../src/mocks/machines.mock.ts';
import type { MockScenario } from '../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function show(scenario: MockScenario = { global: 'populated', endpoints: {} }) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  handles.push(handle);
  render(
    <TestProviders services={createTestServices({ api: handle.client, apiHandle: handle })}>
      <WorkersSection />
    </TestProviders>,
  );
}

const url = WORKER_GATEWAY_MOCK.on.url;
const fingerprint = WORKER_GATEWAY_MOCK.on.fingerprint;

describe('Settings › Workers', () => {
  it('is contributed to the settings dialog with local mode', () => {
    expect(SHELL_SETTINGS_SECTIONS.map((section) => section.id)).toContain('shell-local-workers');
  });

  it('on: where workers connect, the fingerprint, the pairing command with the pin, and the no-password warning', async () => {
    show();
    expect(await screen.findByText(t('localMode.workers.on', { url }))).toBeInTheDocument();
    expect(screen.getByDisplayValue(fingerprint)).toBeInTheDocument();
    const command = screen.getByLabelText(t('localMode.workers.pairLabel'));
    expect((command as HTMLInputElement).value).toContain(`--hub ${url} --pin ${fingerprint}`);
    expect(screen.getByText(t('localMode.workers.noPasswordWarning'))).toBeInTheDocument();
  });

  it('off refuses every worker and the command goes; on again brings it back', async () => {
    show();
    const toggle = await screen.findByRole('switch', { name: t('localMode.workers.switchLabel') });
    await userEvent.click(toggle);
    expect(await screen.findByText(t('localMode.workers.off'))).toBeInTheDocument();
    expect(screen.queryByLabelText(t('localMode.workers.pairLabel'))).toBeNull();
    await userEvent.click(screen.getByRole('switch', { name: t('localMode.workers.switchLabel') }));
    await waitFor(() => {
      expect(screen.getByText(t('localMode.workers.on', { url }))).toBeInTheDocument();
    });
  });

  it('off from the start says so', async () => {
    show({ global: null, endpoints: { getWorkerGateway: { variant: 'empty' } } });
    expect(await screen.findByText(t('localMode.workers.off'))).toBeInTheDocument();
  });
});

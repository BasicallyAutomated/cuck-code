/**
 * Project settings › Supervisor (src/features/code/views/project-settings/SupervisorProtections.tsx in
 * ./Dialogs.tsx; backlog supervisor-behavior-configurable), against the in-process MockBackend: one switch per
 * protection, showing the project's saved layer (the populated mock turned thought-loop protection off); Save sends
 * the project's layer only when a switch moved, and a switch put back to the organisation's value leaves the layer.
 *
 * Negative control: before the change there is no Supervisor section, so every test fails.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { SUPERVISOR_PROTECTION_KEYS } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { SAMPLE_PROJECT, SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import { WorkspaceContext, type WorkspaceValue } from '../../../../src/features/code/state/workspace.ts';
import { ProjectSettingsDialog } from '../../../../src/features/code/views/Dialogs.tsx';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderSettings() {
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  const protect = vi.spyOn(handle.client, 'updateCodeSupervisorProtections');
  const onClose = vi.fn();
  const workspace = {
    project: SAMPLE_PROJECT,
    switches: { git: false, localMode: false },
  } as unknown as WorkspaceValue;
  render(
    <TestProviders services={services}>
      <WorkspaceContext value={workspace}>
        <ProjectSettingsDialog project={SAMPLE_PROJECT} onClose={onClose} onDelete={() => undefined} />
      </WorkspaceContext>
    </TestProviders>,
  );
  return { protect, onClose };
}

const toggle = (key: (typeof SUPERVISOR_PROTECTION_KEYS)[number]) =>
  screen.findByRole('switch', {
    name: new RegExp(t(`code.settings.supervisor.protections.${key}.label`)),
  });
const submit = () => {
  fireEvent.click(screen.getByRole('button', { name: t('code.settings.submit') }));
};

describe('Project settings › Supervisor', () => {
  it('shows one switch per protection, each as the project has it', async () => {
    renderSettings();
    expect(await screen.findByText(t('code.settings.supervisor.title'))).toBeTruthy();
    for (const key of SUPERVISOR_PROTECTION_KEYS) {
      const control = await toggle(key);
      expect(control.getAttribute('aria-checked'), key).toBe(String(key !== 'thoughtLoops'));
    }
  });

  it('saves the project’s layer when a switch moves, and one put back follows the organisation again', async () => {
    const { protect, onClose } = renderSettings();
    fireEvent.click(await toggle('loops'));
    fireEvent.click(await toggle('thoughtLoops'));
    submit();
    await waitFor(() => {
      expect(protect.mock.calls.map(([id, body]) => [id, body])).toEqual([
        [SAMPLE_PROJECT_ID, { scope: 'project', protections: { loops: false } }],
      ]);
    });
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
  });

  it('saves nothing of the supervisor when no switch moved', async () => {
    const { protect, onClose } = renderSettings();
    await toggle('loops');
    submit();
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(protect).not.toHaveBeenCalled();
  });
});

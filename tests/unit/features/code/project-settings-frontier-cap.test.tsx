/**
 * Project settings › Frontier calls per session (src/features/code/views/project-settings/FrontierCapField.tsx in
 * ./Dialogs.tsx; `settings.frontierCap`), against the in-process MockBackend: the field starts on the project's own
 * cap, Save sends the number typed as `settings.frontierCap`, and an emptied field shows the range error and saves
 * nothing.
 *
 * Negative control: on the base before the change there is no such field, so both tests fail.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type { CodeProject } from '../../../../src/api/contract/index.ts';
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

function renderSettings(project: CodeProject) {
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  const update = vi.spyOn(handle.client, 'updateCodeProject');
  const onClose = vi.fn();
  // Only the switches are read by the dialog.
  const workspace = { project, switches: { git: false, localMode: false } } as unknown as WorkspaceValue;
  render(
    <TestProviders services={services}>
      <WorkspaceContext value={workspace}>
        <ProjectSettingsDialog project={project} onClose={onClose} onDelete={() => undefined} />
      </WorkspaceContext>
    </TestProviders>,
  );
  return { update, onClose };
}

const field = () =>
  screen.findByRole<HTMLInputElement>('textbox', { name: new RegExp(t('code.settings.frontierCap')) });

describe('Project settings › Frontier calls per session', () => {
  it('starts on the project’s cap, and saves the number typed', async () => {
    const { update, onClose } = renderSettings(SAMPLE_PROJECT);
    const input = await field();
    expect(input.value).toBe(String(SAMPLE_PROJECT.settings.frontierCap));
    fireEvent.change(input, { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: t('code.settings.submit') }));
    await waitFor(() => {
      expect(update.mock.calls.map(([id, body]) => [id, body.settings?.frontierCap])).toEqual([[SAMPLE_PROJECT_ID, 7]]);
    });
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
  });

  it('shows the range error and saves nothing while the field is empty', async () => {
    const { update } = renderSettings(SAMPLE_PROJECT);
    const input = await field();
    fireEvent.change(input, { target: { value: '' } });
    await waitFor(() => {
      expect(screen.getByText(t('code.settings.frontierCapError'))).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: t('code.settings.submit') }));
    expect(update).not.toHaveBeenCalled();
  });
});

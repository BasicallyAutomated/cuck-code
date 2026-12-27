/**
 * Project settings › Default worker model (src/features/code/views/project-settings/DefaultWorkerModelSelect.tsx in
 * ./Dialogs.tsx), against the in-process MockBackend: the select lists None and the models `GET /v1/models` says are
 * usable (an unavailable one is not offered), and Save sends the choice as `settings.defaultWorkerModel`; a saved
 * model the list no longer has stays shown, marked, and None saves null.
 *
 * Negative control: on the base before the change (c9299b47) both fail (there is no such select).
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type { CodeProject } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { MOCK_MODELS } from '../../../../src/mocks/chat.mock.ts';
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

const select = () =>
  screen.findByRole<HTMLSelectElement>('combobox', { name: new RegExp(t('code.settings.defaultWorkerModel')) });
const optionLabels = (element: HTMLSelectElement) =>
  within(element)
    .getAllByRole('option')
    .map((o) => o.textContent);
/** What each Save sent: the project and its settings' default worker model (undefined: not sent). */
const sent = (update: ReturnType<typeof renderSettings>['update']) =>
  update.mock.calls.map(([projectId, body]) => [projectId, body.settings?.defaultWorkerModel]);

describe('Project settings › Default worker model', () => {
  it('lists None and the usable models, and saves the one picked', async () => {
    const { update, onClose } = renderSettings(SAMPLE_PROJECT);
    const field = await select();
    const usable = MOCK_MODELS.filter((model) => model.available);
    await waitFor(() => {
      expect(optionLabels(field)).toEqual([t('code.settings.defaultWorkerModelNone'), ...usable.map((m) => m.name)]);
    });
    // Not usable now: not offered.
    expect(optionLabels(field)).not.toContain('Albatross');
    expect(field.value).toBe('');
    fireEvent.change(field, { target: { value: 'kestrel-2' } });
    fireEvent.click(screen.getByRole('button', { name: t('code.settings.submit') }));
    await waitFor(() => {
      expect(sent(update)).toEqual([[SAMPLE_PROJECT_ID, 'kestrel-2']]);
    });
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
  });

  it('keeps a saved model the list no longer has, marked, and None saves null', async () => {
    const saved: CodeProject = {
      ...SAMPLE_PROJECT,
      settings: { ...SAMPLE_PROJECT.settings, defaultWorkerModel: 'openai/qwen3.8-27b' },
    };
    const { update } = renderSettings(saved);
    const field = await select();
    await waitFor(() => {
      expect(optionLabels(field)).toContain(
        t('code.settings.defaultWorkerModelUnlisted', { id: 'openai/qwen3.8-27b' }),
      );
    });
    expect(field.value).toBe('openai/qwen3.8-27b');
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: t('code.settings.submit') }));
    await waitFor(() => {
      expect(sent(update)).toEqual([[SAMPLE_PROJECT_ID, null]]);
    });
  });
});

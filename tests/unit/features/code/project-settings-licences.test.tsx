/**
 * Project settings › Licences (src/features/code/views/project-settings/LicenceSettings.tsx in ./Dialogs.tsx;
 * 2026-11-30: the licence check is set project by project), against the in-process MockBackend: each licence class has
 * a select that starts on "Organisation's policy" (nothing stored), Save sends only the classes given an action of the
 * project's own, and choosing "Organisation's policy" again leaves the class out (inherit).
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
  const workspace = { project, switches: { git: false, localMode: false } } as unknown as WorkspaceValue;
  render(
    <TestProviders services={services}>
      <WorkspaceContext value={workspace}>
        <ProjectSettingsDialog project={project} onClose={() => undefined} onDelete={() => undefined} />
      </WorkspaceContext>
    </TestProviders>,
  );
  return update;
}

const field = (licenceClass: 'strong-copyleft' | 'unknown') =>
  screen.findByRole<HTMLSelectElement>('combobox', {
    name: new RegExp(t(`code.settings.licenceClass.${licenceClass}`)),
  });
const sent = (update: ReturnType<typeof renderSettings>) =>
  update.mock.calls.map(([projectId, body]) => [projectId, body.settings?.licences]);

describe('Project settings › Licences', () => {
  it('starts on the organisation’s policy and saves only the classes given the project’s own action', async () => {
    const update = renderSettings(SAMPLE_PROJECT);
    const strong = await field('strong-copyleft');
    expect(strong.value).toBe('inherit');
    fireEvent.change(strong, { target: { value: 'off' } });
    fireEvent.click(screen.getByRole('button', { name: t('code.settings.submit') }));
    await waitFor(() => {
      expect(sent(update)).toEqual([[SAMPLE_PROJECT_ID, { 'strong-copyleft': 'off' }]]);
    });
  });

  it('a class set back to the organisation’s policy is left out (inherit)', async () => {
    const saved: CodeProject = {
      ...SAMPLE_PROJECT,
      settings: { ...SAMPLE_PROJECT.settings, licences: { 'strong-copyleft': 'warn', unknown: 'off' } },
    };
    const update = renderSettings(saved);
    const strong = await field('strong-copyleft');
    expect(strong.value).toBe('warn');
    fireEvent.change(strong, { target: { value: 'inherit' } });
    fireEvent.click(screen.getByRole('button', { name: t('code.settings.submit') }));
    await waitFor(() => {
      expect(sent(update)).toEqual([[SAMPLE_PROJECT_ID, { unknown: 'off' }]]);
    });
  });
});

/**
 * Delete project from the project list's row menu (src/features/code/views/project-delete/useDeleteProject.ts),
 * against the in-process MockBackend: the confirm asks for the project's name typed out and says what goes (its
 * sessions, its folder), the delete runs only once the exact name is typed, and the project leaves the list. While a
 * session runs (the `empty` variant of the preview), nothing is asked and nothing deleted: a toast names the session.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { ProjectList } from '../../../../src/features/code/views/ProjectList.tsx';
import { SAMPLE_PROJECT, SAMPLE_PROJECT_ID, SAMPLE_SESSION } from '../../../../src/mocks/code.mock.ts';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { TestProviders, createFakePlatform, createTestServices } from '../../shell/harness.tsx';

afterEach(cleanup);

function setup(scenario: MockScenario) {
  const apiHandle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  const services = createTestServices({ api: apiHandle.client, apiHandle, platform: createFakePlatform() });
  const remove = vi.spyOn(apiHandle.client, 'deleteCodeProject');
  render(
    <TestProviders services={services}>
      <MemoryRouter>
        <ProjectList />
      </MemoryRouter>
    </TestProviders>,
  );
  return { apiHandle, remove };
}

async function chooseDelete(): Promise<void> {
  fireEvent.click(
    await screen.findByRole('button', { name: t('code.deleteProject.rowActions', { name: SAMPLE_PROJECT.name }) }),
  );
  fireEvent.click(await screen.findByRole('menuitem', { name: t('code.deleteProject.action') }));
}

describe('Delete project', () => {
  it('asks for the name typed out, says what goes, then deletes and leaves the list', async () => {
    const { apiHandle, remove } = setup({ global: 'populated', endpoints: {} });
    await chooseDelete();
    const dialog = await screen.findByRole('dialog', {
      name: t('code.deleteProject.title', { name: SAMPLE_PROJECT.name }),
    });
    expect(dialog.textContent).toContain(t('code.deleteProject.sessions.one'));
    expect(dialog.textContent).toContain(SAMPLE_PROJECT.name);
    const field = within(dialog).getByRole('textbox', {
      name: t('code.deleteProject.field', { name: SAMPLE_PROJECT.name }),
    });
    const confirm = within(dialog).getByRole('button', { name: t('code.deleteProject.confirm') });
    // A wrong name never confirms (the negative control of the typed check).
    fireEvent.change(field, { target: { value: `${SAMPLE_PROJECT.name} ` } });
    fireEvent.click(confirm);
    expect(remove).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: SAMPLE_PROJECT.name } });
    fireEvent.click(confirm);
    await waitFor(() => {
      expect(remove).toHaveBeenCalledWith(SAMPLE_PROJECT_ID);
    });
    expect(await screen.findByText(t('code.deleteProject.deleted', { name: SAMPLE_PROJECT.name }))).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: t('code.projects.open', { name: SAMPLE_PROJECT.name }) })).toBeNull();
    });
    apiHandle.dispose();
  });

  it('cancel deletes nothing', async () => {
    const { apiHandle, remove } = setup({ global: 'populated', endpoints: {} });
    await chooseDelete();
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: t('ui.confirm.cancel') }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(remove).not.toHaveBeenCalled();
    apiHandle.dispose();
  });

  it('while a session runs, asks nothing and deletes nothing: it names the session', async () => {
    const { apiHandle, remove } = setup({
      global: 'populated',
      endpoints: { getCodeProjectDeletion: { variant: 'empty' } },
    });
    await chooseDelete();
    expect(await screen.findByText(t('code.deleteProject.running'))).toBeTruthy();
    expect(
      screen.getByText(t('code.deleteProject.runningDescription', { names: `“${SAMPLE_SESSION.title}”` })),
    ).toBeTruthy();
    expect(
      screen.queryByRole('dialog', { name: t('code.deleteProject.title', { name: SAMPLE_PROJECT.name }) }),
    ).toBeNull();
    expect(remove).not.toHaveBeenCalled();
    apiHandle.dispose();
  });
});

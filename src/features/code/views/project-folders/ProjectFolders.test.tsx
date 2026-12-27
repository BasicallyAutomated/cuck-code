/**
 * The project folder section's four states (A1.21–A1.23) against the in-process mock backend
 * (src/mocks/project-folders.mock.ts): loading, error, empty (the layout, no strays, no writes), populated (both
 * strays with their session, "move to" naming the subfolder, a refused write with its outcome); "move to" and a
 * confirmed delete take the file off the list; the permission toggle flips.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient } from '../../../../api/index.ts';
import { t } from '../../../../copy/index.ts';
import { SAMPLE_PROJECT_ID } from '../../../../mocks/code.mock.ts';
import type { MockScenario } from '../../../../mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../../../../tests/unit/shell/harness.tsx';
import { ProjectFolders } from './ProjectFoldersView.tsx';

afterEach(() => {
  cleanup();
});

function renderWith(scenario: MockScenario) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  render(
    <TestProviders services={createTestServices({ api: handle.client, apiHandle: handle })}>
      <ProjectFolders projectId={SAMPLE_PROJECT_ID} />
    </TestProviders>,
  );
  return handle;
}

const strays = () => screen.findByRole('list', { name: t('projectFolders.strays.title') });

describe('the project folder section', () => {
  it('loading: a busy region and no board yet', async () => {
    renderWith({ global: null, endpoints: { getProjectFolderBoard: { variant: 'loading' } } });
    const region = await screen.findByRole('region', { name: t('projectFolders.regionLabel') });
    expect(region.getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByText('/home/ada/export.csv')).toBeNull();
  });

  it('error: says the folder could not load, with a retry', async () => {
    renderWith({ global: null, endpoints: { getProjectFolderBoard: { variant: 'error' } } });
    expect(await screen.findByText(t('projectFolders.errorTitle'))).toBeTruthy();
    expect(screen.getByRole('button', { name: /retry|try again/i })).toBeTruthy();
  });

  it('empty: the layout, and plainly no strays and no writes', async () => {
    renderWith({ global: null, endpoints: { getProjectFolderBoard: { variant: 'empty' } } });
    expect(await screen.findByText(t('projectFolders.strays.empty'))).toBeTruthy();
    expect(screen.getByText(t('projectFolders.writes.empty'))).toBeTruthy();
    expect(screen.getByText('outputs/')).toBeTruthy();
    expect(screen.getByText('.app/plans/')).toBeTruthy();
  });

  it('populated: both strays with their session, move names the subfolder, the refused write says why', async () => {
    renderWith({ global: 'populated', endpoints: {} });
    const list = await strays();
    expect(within(list).getByText('/home/ada/export.csv')).toBeTruthy();
    expect(within(list).getByText('/tmp/build-notes.md')).toBeTruthy();
    expect(within(list).getAllByText(t('projectFolders.strays.session', { id: '7a1d2c3b' }))).toHaveLength(2);
    expect(
      within(list).getByRole('button', { name: t('projectFolders.strays.moveTo', { folder: 'outputs/' }) }),
    ).toBeTruthy();
    expect(
      within(list).getByRole('button', { name: t('projectFolders.strays.moveTo', { folder: 'notes/' }) }),
    ).toBeTruthy();
    expect(screen.getByText(t('projectFolders.writes.outcome.refused_no_permission'))).toBeTruthy();
  });

  it('move and a confirmed delete take the file off the list; the permission toggle flips', async () => {
    const user = userEvent.setup();
    renderWith({ global: 'populated', endpoints: {} });
    const list = await strays();
    await user.click(
      within(list).getByRole('button', { name: t('projectFolders.strays.moveTo', { folder: 'outputs/' }) }),
    );
    expect(await screen.findByText(t('projectFolders.strays.moved'))).toBeTruthy();
    expect(screen.queryByText('/home/ada/export.csv')).toBeNull();
    await user.click(within(await strays()).getByRole('button', { name: t('projectFolders.strays.delete') }));
    await user.click(await screen.findByRole('button', { name: t('projectFolders.strays.delete') }));
    expect(await screen.findByText(t('projectFolders.strays.empty'))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: t('projectFolders.outside.allow') }));
    expect(await screen.findByText(t('projectFolders.outside.allowed'))).toBeTruthy();
  });
});

/**
 * The Code tab's Resources panel against the in-process MockBackend: a project's linked databases and deployments with
 * their notes, the empty and error states, and the link to the Databases tab.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { ProjectResourcesList } from '../../../../src/features/code/views/resources/ResourcesPanel.tsx';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import { HUB_DATABASE, PRECISION_DEPLOYMENT } from '../../../../src/mocks/databases.mock.ts';
import type { GlobalState } from '../../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderIn(state: GlobalState) {
  const apiHandle = createInProcessApiClient({
    scenario: { global: state, endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(apiHandle);
  render(
    <TestProviders services={createTestServices({ api: apiHandle.client, apiHandle })}>
      <ProjectResourcesList projectId={SAMPLE_PROJECT_ID} />
    </TestProviders>,
  );
}

describe('Resources panel', () => {
  it('lists the project’s databases and deployments with their notes, and links to the Databases tab', async () => {
    renderIn('populated');
    const databases = await screen.findByRole('list', { name: t('projectResources.databases') });
    expect(within(databases).getByText(HUB_DATABASE.name)).toBeInTheDocument();
    expect(within(databases).getByText(HUB_DATABASE.notes)).toBeInTheDocument();
    const deployments = screen.getByRole('list', { name: t('projectResources.deployments') });
    expect(within(deployments).getByText(PRECISION_DEPLOYMENT.name)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: t('projectResources.manage') })).toHaveAttribute('href', '/databases');
  });

  it('says when nothing is linked, and when the list fails', async () => {
    renderIn('empty');
    expect(await screen.findByText(t('projectResources.empty.title'))).toBeInTheDocument();
    cleanup();
    renderIn('error');
    expect(await screen.findByText(t('projectResources.errorTitle'))).toBeInTheDocument();
  });
});

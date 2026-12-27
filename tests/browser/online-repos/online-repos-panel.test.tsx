/**
 * The online repositories panel at a desktop's side bar, a phone's and a wide width, against the in-process mock
 * backend: every state draws what it says and nothing is cut off sideways, the long address and file names included.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { en } from '../../../src/copy/en/index.ts';
import { OnlineReposList } from '../../../src/features/code/views/online-repos/OnlineReposView.tsx';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import type { MockScenario } from '../../../src/mocks/scenario.ts';
import { COLLEAGUE, ORIGINAL, OWN_COPY } from '../../../src/mocks/online-repos.mock.ts';
import {
  createFakePlatform,
  createTestQueryClient,
  createTestServices,
  TestProviders,
} from '../../unit/shell/harness.tsx';

const copy = en.onlineRepos;
const handles: ApiClientHandle[] = [];
afterEach(async () => {
  await cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

const SIZES = [
  { name: 'side bar', width: 320, height: 1400 },
  { name: 'wide', width: 900, height: 1200 },
  { name: 'phone', width: 390, height: 844 },
] as const;

const noSideways = async (): Promise<void> => {
  await expect.poll(() => document.documentElement.scrollWidth <= window.innerWidth + 1, { timeout: 2_000 }).toBe(true);
};

describe.each(SIZES)('the online repositories panel at $name width', ({ width, height }) => {
  const draw = async (scenario: MockScenario) => {
    await page.viewport(width, height);
    const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
    handles.push(handle);
    const services = createTestServices({
      api: handle.client,
      apiHandle: handle,
      platform: createFakePlatform(),
      queryClient: createTestQueryClient(),
    });
    await render(
      <TestProviders services={services}>
        <OnlineReposList projectId={SAMPLE_PROJECT_ID} onAsk={() => undefined} />
      </TestProviders>,
    );
  };

  it('loading, empty and error say so', async () => {
    await draw({ global: null, endpoints: { listOnlineRepos: { variant: 'loading' } } });
    await expect.element(page.getByRole('region', { name: copy.regionLabel })).toHaveAttribute('aria-busy', 'true');
    await cleanup();
    await draw({ global: null, endpoints: { listOnlineRepos: { variant: 'empty' } } });
    await expect.element(page.getByText(copy.empty.title)).toBeVisible();
    await noSideways();
    await cleanup();
    await draw({ global: null, endpoints: { listOnlineRepos: { variant: 'error' } } });
    await expect.element(page.getByText(copy.errorTitle)).toBeVisible();
    await noSideways();
  });

  it('populated: each repository with what can be done now; the news opens; the add dialog fits', async () => {
    await draw({ global: 'populated', endpoints: {} });
    for (const repo of [ORIGINAL, COLLEAGUE, OWN_COPY])
      await expect.element(page.getByRole('heading', { name: repo.name })).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: copy.news.show }).first());
    await expect.element(page.getByText(ORIGINAL.commits[1]?.title ?? '')).toBeVisible();
    await noSideways();
    await userEvent.click(page.getByRole('button', { name: copy.add.button }));
    await expect.element(page.getByRole('dialog', { name: copy.add.title })).toBeVisible();
    await noSideways();
  });
});

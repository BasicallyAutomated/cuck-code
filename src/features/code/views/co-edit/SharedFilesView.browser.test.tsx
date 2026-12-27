/**
 * The Shared files panel (A4g.9) in its four states (loading, empty, error, populated), at a desktop width and at a
 * phone's, against the in-process mock backend: each state draws what it says (the populated one: both agents, their
 * claimed lines, the edits not on disk yet and a failed typecheck beside passing tests), and nothing is cut off
 * sideways.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../api/index.ts';
import { en } from '../../../../copy/en/index.ts';
import { SAMPLE_PROJECT_ID } from '../../../../mocks/code.mock.ts';
import { SAMPLE_SHARED_FILE } from '../../../../mocks/co-editing.mock.ts';
import type { MockScenario } from '../../../../mocks/scenario.ts';
import {
  createFakePlatform,
  createTestQueryClient,
  createTestServices,
  TestProviders,
} from '../../../../../tests/unit/shell/harness.tsx';
import { SharedFilesList } from './SharedFilesView.tsx';

const copy = en.coEditing;
const handles: ApiClientHandle[] = [];
afterEach(async () => {
  await cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

const SIZES = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844 },
] as const;

const noSideways = async (): Promise<void> => {
  await expect.poll(() => document.documentElement.scrollWidth <= window.innerWidth + 1, { timeout: 2_000 }).toBe(true);
};

describe.each(SIZES)('the Shared files panel at $name width', ({ width, height }) => {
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
        <SharedFilesList projectId={SAMPLE_PROJECT_ID} />
      </TestProviders>,
    );
  };

  it('loading: the region is busy and named', async () => {
    await draw({ global: null, endpoints: { listCodeSharedFiles: { variant: 'loading' } } });
    await expect.element(page.getByRole('region', { name: copy.listLabel })).toHaveAttribute('aria-busy', 'true');
    await noSideways();
  });

  it('empty: says no file is shared', async () => {
    await draw({ global: null, endpoints: { listCodeSharedFiles: { variant: 'empty' } } });
    await expect.element(page.getByText(copy.empty.title)).toBeVisible();
    await noSideways();
  });

  it('error: says they could not load', async () => {
    await draw({ global: null, endpoints: { listCodeSharedFiles: { variant: 'error' } } });
    await expect.element(page.getByText(copy.errorTitle)).toBeVisible();
    await noSideways();
  });

  it('populated: the agents, their claims, the edits ahead of the disk and the checks', async () => {
    await draw({ global: 'populated', endpoints: {} });
    await expect.element(page.getByRole('heading', { name: SAMPLE_SHARED_FILE.path })).toBeVisible();
    await expect.element(page.getByText('Ann').first()).toBeVisible();
    await expect.element(page.getByText('Bo').first()).toBeVisible();
    await expect.element(page.getByText('Sam')).toBeVisible();
    await expect.element(page.getByRole('button', { name: copy.edit.open })).toBeVisible();
    await expect.element(page.getByText('Lines 5–8')).toBeVisible();
    await expect.element(page.getByText('2 edits not on disk yet')).toBeVisible();
    await expect.element(page.getByText(copy.status.failed)).toBeVisible();
    await expect.element(page.getByText(copy.status.passed)).toBeVisible();
    await noSideways();
  });
});

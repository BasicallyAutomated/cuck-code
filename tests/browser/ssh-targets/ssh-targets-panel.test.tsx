/**
 * The SSH targets panel (A6.1, A6.2) in its four states (loading, empty, error, populated), at a desktop width and at
 * a phone's, against the in-process mock backend: each state draws what it says, nothing is cut off sideways, and the
 * add dialog fits a phone too.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { en } from '../../../src/copy/en/index.ts';
import { SshTargetsList } from '../../../src/features/code/views/ssh-targets/SshTargetsView.tsx';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import type { MockScenario } from '../../../src/mocks/scenario.ts';
import { ROUTER } from '../../../src/mocks/ssh-targets.mock.ts';
import {
  createFakePlatform,
  createTestQueryClient,
  createTestServices,
  TestProviders,
} from '../../unit/shell/harness.tsx';

const copy = en.sshTargets;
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

describe.each(SIZES)('the SSH targets panel at $name width', ({ width, height }) => {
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
        <SshTargetsList projectId={SAMPLE_PROJECT_ID} />
      </TestProviders>,
    );
  };

  it('loading: the region is busy and named', async () => {
    await draw({ global: null, endpoints: { listSshTargets: { variant: 'loading' } } });
    await expect.element(page.getByRole('region', { name: copy.regionLabel })).toHaveAttribute('aria-busy', 'true');
    await noSideways();
  });

  it('empty: says there are none, and offers to add one', async () => {
    await draw({ global: null, endpoints: { listSshTargets: { variant: 'empty' } } });
    await expect.element(page.getByText(copy.empty.title)).toBeVisible();
    await expect.element(page.getByRole('button', { name: copy.add.button })).toBeVisible();
    await noSideways();
  });

  it('error: says they could not load', async () => {
    await draw({ global: null, endpoints: { listSshTargets: { variant: 'error' } } });
    await expect.element(page.getByText(copy.errorTitle)).toBeVisible();
    await noSideways();
  });

  it('populated: the targets, their pinned keys and the kill switch; the add dialog fits', async () => {
    await draw({ global: 'populated', endpoints: {} });
    await expect.element(page.getByRole('heading', { name: ROUTER.name })).toBeVisible();
    await expect.element(page.getByText(new RegExp(ROUTER.hostKey.fingerprint.replace('+', '\\+')))).toBeVisible();
    await expect.element(page.getByRole('button', { name: copy.kill.button }).first()).toBeVisible();
    await noSideways();
    await userEvent.click(page.getByRole('button', { name: copy.add.button }));
    await expect.element(page.getByRole('dialog', { name: copy.add.title })).toBeVisible();
    await noSideways();
  });
});

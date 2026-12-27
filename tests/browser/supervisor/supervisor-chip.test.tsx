/**
 * The supervisor chip (A2b.8, A2b.13) in its four states (loading, empty, error, populated), at a desktop width and
 * at a phone's: each state draws what it says, nothing is cut off sideways, the populated chip opens its sheet of
 * steps, and a tripped organisation shows that every agent is paused, with Resume for an admin only.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import type { AsyncState } from '@cuckcode/ui';
import type { CodeSupervisorStatus, SpendTripwireStatus } from '../../../src/api/contract/index.ts';
import { en } from '../../../src/copy/en/index.ts';
import { SupervisorContent } from '../../../src/features/code/panels/supervisor/SupervisorContent.tsx';
import { SAMPLE_SUPERVISOR, SAMPLE_TRIPPED, SAMPLE_TRIPWIRE } from '../../../src/mocks/supervisor-status.mock.ts';

afterEach(async () => {
  await cleanup();
});

const copy = en.code.supervisor;
const ERROR = { code: 'unavailable', message: 'down', retryable: true, requestId: 'r' } as const;
const SIZES = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844 },
] as const;
const EMPTY: CodeSupervisorStatus = { ...SAMPLE_SUPERVISOR, health: 'green', targets: [], events: [] };

const noSideways = async (): Promise<void> => {
  await expect.poll(() => document.documentElement.scrollWidth <= window.innerWidth + 1, { timeout: 2_000 }).toBe(true);
};

describe.each(SIZES)('the supervisor chip at $name width', ({ width, height }) => {
  const draw = async (
    state: AsyncState<CodeSupervisorStatus>,
    tripwire: SpendTripwireStatus | null = SAMPLE_TRIPWIRE,
    resumed: number[] = [],
  ) => {
    await page.viewport(width, height);
    await render(
      <SupervisorContent state={state} tripwire={tripwire} resuming={false} onResume={() => resumed.push(1)} />,
    );
  };

  it('loading: the region is busy and named', async () => {
    await draw({ status: 'loading' });
    await expect.element(page.getByRole('region', { name: copy.region })).toHaveAttribute('aria-busy', 'true');
    await noSideways();
  });

  it('empty: says there is nothing to watch yet', async () => {
    await draw({ status: 'success', data: EMPTY });
    await expect.element(page.getByText(copy.emptyTitle)).toBeVisible();
    await expect.element(page.getByText(copy.emptyHelp)).toBeVisible();
    await noSideways();
  });

  it('error: says it could not load and retries', async () => {
    let retried = 0;
    await draw({ status: 'error', error: ERROR, retry: () => (retried += 1) });
    await expect.element(page.getByText(copy.loadFailed)).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: en.errors.retry }));
    expect(retried).toBe(1);
    await noSideways();
  });

  it('populated: the light on the chip, and its sheet lists what was seen and done', async () => {
    await draw({ status: 'success', data: SAMPLE_SUPERVISOR });
    const chip = page.getByRole('button', { name: `Supervisor: ${copy.health.amber}` });
    await expect.element(chip).toBeVisible();
    await userEvent.click(chip);
    await expect.element(page.getByText(copy.intro)).toBeVisible();
    await expect.element(page.getByText(copy.action.restart_from_checkpoint)).toBeVisible();
    await expect.element(page.getByText(copy.action.nudge)).toBeVisible();
    await expect.element(page.getByText(/fs\.edit failed 6 times/).first()).toBeVisible();
    await noSideways();
  });

  it('tripped: every agent is paused; a member is told to ask an admin', async () => {
    await draw({ status: 'success', data: SAMPLE_SUPERVISOR }, SAMPLE_TRIPPED);
    await expect.element(page.getByText(copy.tripped)).toBeVisible();
    await expect.element(page.getByText(/3 runs are waiting/)).toBeVisible();
    await expect.element(page.getByText(copy.askAdmin)).toBeVisible();
    await expect.element(page.getByRole('button', { name: copy.resume })).not.toBeInTheDocument();
    await noSideways();
  });

  it('tripped: an admin resumes the agents', async () => {
    const resumed: number[] = [];
    await draw({ status: 'success', data: SAMPLE_SUPERVISOR }, { ...SAMPLE_TRIPPED, canManage: true }, resumed);
    await userEvent.click(page.getByRole('button', { name: copy.resume }));
    expect(resumed).toEqual([1]);
    await noSideways();
  });
});

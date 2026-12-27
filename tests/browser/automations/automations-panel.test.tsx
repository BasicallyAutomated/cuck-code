/**
 * The Code tab's Automations panel (A2b.1, A2b.5, A2b.6) in a real engine, at a desktop and a phone width: its four
 * states (loading, error with retry, empty, populated), and in the populated one what a person must be able to read —
 * a run waiting on its budget says how much it spent of its cap and offers to resume, a monitor shows its health, an
 * outgoing webhook shows its attempts — without the panel scrolling sideways at the phone width.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import type { AsyncState } from '@cuckcode/ui';
import type { CodeAutomations, QueuedRun } from '../../../src/api/contract/index.ts';
import { en } from '../../../src/copy/en/index.ts';
import { AutomationsView } from '../../../src/features/code/panels/automations/AutomationsView.tsx';
import { generateAutomations } from '../../../src/mocks/automations.mock.ts';

afterEach(async () => {
  await cleanup();
});

const copy = en.code.automations;
const SIZES = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844 },
] as const;

function View(props: { readonly state: AsyncState<CodeAutomations>; readonly resumed?: QueuedRun[] }) {
  return (
    <div style={{ width: '100%', maxWidth: '28rem', height: '40rem', display: 'flex', flexDirection: 'column' }}>
      <AutomationsView
        state={props.state}
        busyId={null}
        onCreate={() => undefined}
        onResume={(run) => props.resumed?.push(run)}
        onDelete={() => undefined}
      />
    </div>
  );
}

/** Nothing on the page is wider than the window (no sideways scrolling at a phone width). */
const fits = (): boolean => document.documentElement.scrollWidth <= window.innerWidth;

describe.each(SIZES)('the Automations panel at $name width', ({ width, height }) => {
  it('loading: the region is busy', async () => {
    await page.viewport(width, height);
    await render(<View state={{ status: 'loading' }} />);
    const region = page.getByRole('region', { name: copy.regionLabel });
    await expect.element(region).toHaveAttribute('aria-busy', 'true');
    expect(fits()).toBe(true);
  });

  it('error: says so and retries', async () => {
    await page.viewport(width, height);
    let retried = 0;
    await render(
      <View
        state={{
          status: 'error',
          error: { code: 'unavailable', message: 'down', retryable: true, requestId: 'r' },
          retry: () => {
            retried += 1;
          },
        }}
      />,
    );
    await expect.element(page.getByText(copy.errorTitle)).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: en.errors.retry }));
    expect(retried).toBe(1);
    expect(fits()).toBe(true);
  });

  it('empty: says what an automation can do', async () => {
    await page.viewport(width, height);
    await render(<View state={{ status: 'success', data: { triggers: [], runs: [], outputs: [], deliveries: [] } }} />);
    await expect.element(page.getByText(copy.empty.title)).toBeVisible();
    await expect.element(page.getByText(copy.empty.description)).toBeVisible();
    await expect.element(page.getByRole('button', { name: copy.create.button })).toBeVisible();
    expect(fits()).toBe(true);
  });

  it('populated: a waiting run says why and resumes; a monitor shows its health; a webhook its attempts', async () => {
    await page.viewport(width, height);
    const resumed: QueuedRun[] = [];
    await render(<View state={{ status: 'success', data: generateAutomations() }} resumed={resumed} />);
    await expect.element(page.getByText('Nightly dependency check').first()).toBeVisible();
    await expect.element(page.getByText('Staging health')).toBeVisible();
    await expect.element(page.getByText(copy.health.failing)).toBeVisible();
    const parked = page.getByText(/Spent \$2\.40 of its \$2 cap/);
    await expect.element(parked).toBeVisible();
    await expect.element(page.getByText('hooks.example.com')).toBeVisible();
    await expect.element(page.getByText('2 attempts')).toBeVisible();
    await expect.element(page.getByText('automation/release-notes-v2')).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: copy.resumeUncapped }));
    expect(resumed.map((run) => run.id)).toEqual(['run-parked-budget']);
    expect(fits()).toBe(true);
  });
});

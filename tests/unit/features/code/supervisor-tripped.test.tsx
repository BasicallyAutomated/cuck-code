/**
 * The supervisor chip's tripped callout (spend tripwire research 2026-12-02 § 4.5, test 8): what tripped the wire,
 * the subscriptions' equivalent spend apart, who spent it, the turns it stopped (to send again) apart from the runs
 * waiting, Resume for an admin, and a link to the tripwire's settings on the Spending tab.
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupervisorContent } from '../../../../src/features/code/panels/supervisor/SupervisorContent.tsx';
import { SAMPLE_SUPERVISOR, SAMPLE_TRIPPED } from '../../../../src/mocks/supervisor-status.mock.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

afterEach(() => {
  cleanup();
});

describe('the supervisor chip when the spend tripwire tripped', () => {
  it('names the rule, the equivalent spend, who spent it, the stopped turns and the waiting runs', async () => {
    const onSettings = vi.fn();
    render(
      <TestProviders services={createTestServices()}>
        <SupervisorContent
          state={{ status: 'success', data: SAMPLE_SUPERVISOR }}
          tripwire={SAMPLE_TRIPPED}
          resuming={false}
          onResume={() => undefined}
          onSettings={onSettings}
        />
      </TestProviders>,
    );
    expect(await screen.findByText('Billed AI work is paused: spend passed a limit')).toBeInTheDocument();
    expect(screen.getByText('$16.40 was billed in 15 minutes, past the $15 limit.')).toBeInTheDocument();
    expect(
      screen.getByText('Subscriptions used $14.31 of equivalent spend, which does not count.'),
    ).toBeInTheDocument();
    expect(screen.getByText('3 runs are waiting.')).toBeInTheDocument();
    const spentBy = screen.getByRole('list', { name: 'Spent by' });
    expect(spentBy).toHaveTextContent('Fix the checkout tests · Team API key · $12.10');
    expect(spentBy).toHaveTextContent('knowledge.embed · Fireworks · $4.30');
    expect(
      screen.getByText('Stopped: Fix the checkout tests. Send its message again once billed work resumes.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Resume them from here when you are ready.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Tripwire settings' }));
    expect(onSettings).toHaveBeenCalledOnce();
  });
});

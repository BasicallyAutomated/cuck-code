import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { thinkingSummary } from '@cuckcode/ui/internal/Chat/format.ts';
import { ThinkingBlock } from './ThinkingBlock.tsx';

afterEach(cleanup);

describe('thinkingSummary', () => {
  it('says how long it thought, in seconds then minutes, with plural forms', () => {
    expect(thinkingSummary('complete', 1_000)).toBe(t('ui.thinkingBlock.seconds.one', { count: '1' }));
    expect(thinkingSummary('complete', 200)).toBe(t('ui.thinkingBlock.seconds.one', { count: '1' }));
    expect(thinkingSummary('complete', 12_400)).toBe(t('ui.thinkingBlock.seconds.other', { count: '12' }));
    expect(thinkingSummary('complete', 84_000)).toBe(t('ui.thinkingBlock.minutes.one', { count: '1' }));
    expect(thinkingSummary('complete', 150_000)).toBe(t('ui.thinkingBlock.minutes.other', { count: '3' }));
  });

  it('names streaming, stopped and unknown-duration reasoning', () => {
    expect(thinkingSummary('streaming', 5_000)).toBe(t('ui.thinkingBlock.streaming'));
    expect(thinkingSummary('stopped', 5_000)).toBe(t('ui.thinkingBlock.stopped'));
    expect(thinkingSummary('complete', undefined)).toBe(t('ui.thinkingBlock.complete'));
  });
});

describe('ThinkingBlock', () => {
  it('is collapsed by default; the summary toggles the rendered reasoning', async () => {
    const user = userEvent.setup();
    render(
      <ThinkingBlock status="complete" durationMs={12_000}>
        <p>reasoning body</p>
      </ThinkingBlock>,
    );
    const toggle = screen.getByRole('button', { name: t('ui.thinkingBlock.seconds.other', { count: '12' }) });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('reasoning body')).toBeNull();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('reasoning body')).toBeVisible();
    // Keyboard: Enter on the focused summary closes it again.
    await user.keyboard('{Enter}');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it("shows the newest line while streaming, with no eye of its own (the reply's mark watches), and marks the panel busy", () => {
    const { container } = render(
      <ThinkingBlock status="streaming" latestLine="  weighing the second option  " defaultOpen>
        <p>so far</p>
      </ThinkingBlock>,
    );
    expect(screen.getByRole('button', { name: t('ui.thinkingBlock.streaming') })).toBeInTheDocument();
    expect(container.querySelector('[data-ui="swell-indicator"], [data-ui="tag-eye"]')).toBeNull();
    expect(screen.getByText('weighing the second option')).toBeInTheDocument();
    expect(screen.getByText('so far').closest('[aria-busy="true"]')).not.toBeNull();
  });

  it('reports open changes (controlled)', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <ThinkingBlock status="complete" open={false} onOpenChange={onOpenChange}>
        <p>hidden</p>
      </ThinkingBlock>,
    );
    await user.click(screen.getByRole('button'));
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(screen.getByRole('button')).toHaveAttribute('aria-expanded', 'false');
  });
});

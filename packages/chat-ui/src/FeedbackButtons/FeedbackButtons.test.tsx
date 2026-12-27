import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { FeedbackValue } from '@cuckcode/ui/internal/types.ts';
import { FeedbackButtons } from './FeedbackButtons.tsx';

afterEach(cleanup);

function Harness({ onReasonChange }: { readonly onReasonChange?: (id: string) => void }) {
  const [value, setValue] = useState<FeedbackValue | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  return (
    <FeedbackButtons
      value={value}
      onChange={setValue}
      reason={reason}
      {...(onReasonChange === undefined
        ? {}
        : {
            onReasonChange: (id: string) => {
              setReason(id);
              onReasonChange(id);
            },
          })}
    />
  );
}

describe('FeedbackButtons', () => {
  it('is a named group of two toggles; pressing the pressed one clears it', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.getByRole('group', { name: t('ui.feedback.label') })).toBeInTheDocument();
    const up = screen.getByRole('button', { name: t('ui.feedback.up') });
    const down = screen.getByRole('button', { name: t('ui.feedback.down') });
    await user.click(up);
    expect(up).toHaveAttribute('aria-pressed', 'true');
    expect(down).toHaveAttribute('aria-pressed', 'false');
    await user.click(down);
    expect(up).toHaveAttribute('aria-pressed', 'false');
    expect(down).toHaveAttribute('aria-pressed', 'true');
    await user.click(down);
    expect(down).toHaveAttribute('aria-pressed', 'false');
    // Without onReasonChange, a thumbs-down asks nothing more.
    await user.click(down);
    expect(screen.queryByRole('button', { name: t('ui.feedback.reason') })).toBeNull();
  });

  it('offers reasons after a thumbs-down as a single-choice menu', async () => {
    const user = userEvent.setup();
    const onReasonChange = vi.fn();
    render(<Harness onReasonChange={onReasonChange} />);
    expect(screen.queryByRole('button', { name: t('ui.feedback.reason') })).toBeNull();
    await user.click(screen.getByRole('button', { name: t('ui.feedback.down') }));
    await user.click(screen.getByRole('button', { name: t('ui.feedback.reason') }));
    const item = await screen.findByRole('menuitemradio', { name: t('ui.feedback.reasons.unhelpful') });
    expect(item).toHaveAttribute('aria-checked', 'false');
    await user.click(item);
    expect(onReasonChange).toHaveBeenCalledWith('unhelpful');
    expect(
      screen.getByRole('button', {
        name: t('ui.feedback.reasonChosen', { reason: t('ui.feedback.reasons.unhelpful') }),
      }),
    ).toBeInTheDocument();
  });
});

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import { ChannelToggle } from './ChannelToggle.tsx';

afterEach(cleanup);

const label = 'Push for Mentions' as CopyText;

describe('ChannelToggle', () => {
  it('a checkbox named by its label, with no visible words', async () => {
    const onChange = vi.fn();
    render(<ChannelToggle label={label} checked={false} onChange={onChange} />);
    const box = screen.getByRole('checkbox', { name: 'Push for Mentions' });
    expect(box).not.toBeChecked();
    expect(screen.queryByText('Push for Mentions')).toBeNull();
    await userEvent.click(box);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('while saving: busy, the asked-for value kept, a second change ignored', async () => {
    const onChange = vi.fn();
    render(<ChannelToggle label={label} checked onChange={onChange} pending />);
    const box = screen.getByRole('checkbox', { name: 'Push for Mentions' });
    expect(box).toBeChecked();
    expect(box).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(box);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('unavailable: off, disabled and said so', () => {
    render(<ChannelToggle label={label} checked onChange={vi.fn()} unavailable />);
    const box = screen.getByRole('checkbox', {
      name: `Push for Mentions (${t('ui.reach.matrix.unavailable')})`,
    });
    expect(box).not.toBeChecked();
    expect(box).toBeDisabled();
  });
});

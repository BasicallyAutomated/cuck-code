import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ReasonPicker } from './ReasonPicker.tsx';

afterEach(cleanup);

const REASONS = () => [
  {
    id: 'harassment',
    label: t('gallery.moderation.samples.harassment'),
    description: t('gallery.moderation.samples.harassmentHint'),
  },
  { id: 'spam', label: t('gallery.moderation.samples.spam') },
];

describe('ReasonPicker', () => {
  it('a radio per reason, in order, with its help; choosing one hands back its id', async () => {
    const change = vi.fn();
    render(<ReasonPicker label={t('ui.moderation.reasonLabel')} reasons={REASONS()} value={null} onChange={change} />);
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(2);
    expect(screen.getByRole('radio', { name: t('gallery.moderation.samples.harassment') })).toHaveAccessibleDescription(
      t('gallery.moderation.samples.harassmentHint'),
    );
    await userEvent.click(screen.getByRole('radio', { name: t('gallery.moderation.samples.spam') }));
    expect(change).toHaveBeenCalledWith('spam');
  });

  it('shows the field error', () => {
    render(
      <ReasonPicker
        label={t('ui.moderation.reasonLabel')}
        reasons={REASONS()}
        value={null}
        onChange={vi.fn()}
        error={t('ui.moderation.reasonRequired')}
      />,
    );
    expect(screen.getByText(t('ui.moderation.reasonRequired'))).toBeInTheDocument();
  });
});

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../src/copy/index.ts';
import { WhenPicker } from './WhenPicker.tsx';

afterEach(cleanup);

const NOW = new Date('2026-10-16T15:30:00');
const c = (text: string): CopyText => text as CopyText;

describe('WhenPicker', () => {
  it('picks a preset, or a date and time of one’s own that must be in the future', async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    render(
      <WhenPicker
        trigger={{ label: c('Remind me') }}
        presets={[{ id: 'p', label: c('Tonight'), at: new Date('2026-10-16T20:00:00').toISOString() }]}
        onPick={onPick}
        confirmLabel={c('Set')}
        now={NOW}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Remind me' }));
    expect(await screen.findByRole('dialog', { name: 'Remind me' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Set' }));
    expect(screen.getByText(t('ui.whenPicker.incomplete'))).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: t('ui.whenPicker.date') }), '2026-10-15');
    await user.click(screen.getByRole('button', { name: 'Set' }));
    expect(onPick).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /^Tonight/ }));
    expect(onPick).toHaveBeenCalledWith(new Date('2026-10-16T20:00:00').toISOString());
  });
});

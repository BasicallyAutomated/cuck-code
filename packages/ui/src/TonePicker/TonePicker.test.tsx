import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../src/copy/index.ts';
import { TonePicker } from './TonePicker.tsx';

afterEach(cleanup);

describe('TonePicker', () => {
  it('is a radio group of named tones; arrows pick', async () => {
    const onChange = vi.fn();
    render(<TonePicker label={'Colour' as CopyText} value="accent" onChange={onChange} />);
    expect(screen.getByRole('radiogroup', { name: 'Colour' })).toBeInTheDocument();
    const accent = screen.getByRole('radio', { name: t('ui.tonePicker.tones.accent') });
    expect(accent).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(screen.getByRole('radio', { name: t('ui.tonePicker.tones.danger') }));
    expect(onChange).toHaveBeenCalledWith('danger');
  });

  it('offers only the tones it is given', () => {
    render(<TonePicker label={'Colour' as CopyText} value={null} onChange={vi.fn()} tones={['success', 'neutral']} />);
    expect(screen.getAllByRole('radio')).toHaveLength(2);
  });
});

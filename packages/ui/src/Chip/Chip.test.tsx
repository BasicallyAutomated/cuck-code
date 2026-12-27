import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Chip } from './Chip.tsx';

afterEach(cleanup);

const label = t('gallery.inputs.chips.removable');

describe('Chip', () => {
  it('shows its value without a button unless it is removable', () => {
    render(<Chip label={label} />);
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('names its remove button after the value and calls onRemove', async () => {
    const user = userEvent.setup();
    const onRemove = vi.fn();
    render(<Chip label={label} onRemove={onRemove} />);
    await user.click(screen.getByRole('button', { name: t('ui.chip.remove', { label }) }));
    expect(onRemove).toHaveBeenCalledOnce();
  });

  it('takes a custom remove label and can be disabled', () => {
    render(<Chip label={label} onRemove={vi.fn()} removeLabel={t('ui.combobox.clear')} disabled />);
    expect(screen.getByRole('button', { name: t('ui.combobox.clear') })).toBeDisabled();
  });

  it('an invalid chip says why after its value, and shows a quieter detail', () => {
    render(<Chip label="Sam" detail="sam@northwind" invalid={t('ui.mail.compose.invalidAddress')} />);
    expect(screen.getByText(`, ${t('ui.mail.compose.invalidAddress')}`)).toBeInTheDocument();
    expect(screen.getByText('sam@northwind')).toBeInTheDocument();
  });
});

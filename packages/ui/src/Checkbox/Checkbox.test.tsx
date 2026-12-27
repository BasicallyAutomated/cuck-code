import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Checkbox } from './Checkbox.tsx';

afterEach(cleanup);

const label = t('ui.mail.bulk.selectAll');

describe('Checkbox', () => {
  it('is a named checkbox that reports its new state', async () => {
    const onChange = vi.fn();
    render(<Checkbox label={label} checked={false} onChange={onChange} />);
    const box = screen.getByRole('checkbox', { name: label });
    expect(box).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(box);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('is mixed while indeterminate', () => {
    render(<Checkbox label={label} checked={false} indeterminate onChange={vi.fn()} />);
    expect(screen.getByRole('checkbox', { name: label })).toHaveAttribute('aria-checked', 'mixed');
  });
});

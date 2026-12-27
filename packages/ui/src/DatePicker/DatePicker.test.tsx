import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { IsoDate } from '../types.ts';
import { formatDate } from '../lib/dates.ts';
import { DatePicker } from './DatePicker.tsx';

afterEach(cleanup);

const label = t('gallery.inputs.datePicker.label');
const TODAY: IsoDate = '2026-10-14';

function Controlled({
  initial = null,
  onChange = vi.fn(),
  min,
}: {
  readonly initial?: IsoDate | null;
  readonly onChange?: (date: IsoDate | null) => void;
  readonly min?: IsoDate;
}) {
  const [value, setValue] = useState(initial);
  return (
    <DatePicker
      label={label}
      today={TODAY}
      value={value}
      {...(min === undefined ? {} : { min })}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

describe('DatePicker', () => {
  it('reads typed dates on blur and rewrites them in the locale', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    const input = screen.getByRole('textbox', { name: label });
    await user.type(input, '10/20/2026');
    await user.tab();
    expect(onChange).toHaveBeenLastCalledWith('2026-10-20');
    expect(input).toHaveValue('Oct 20, 2026');
    await user.clear(input);
    await user.type(input, '2026-11-02{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('2026-11-02');
    expect(input).toHaveValue('Nov 2, 2026');
  });

  it('keeps text that is not a date and explains; clearing emits null', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Controlled initial="2026-10-20" onChange={onChange} min={TODAY} />);
    const input = screen.getByRole('textbox', { name: label });
    await user.clear(input);
    await user.type(input, 'someday');
    await user.tab();
    expect(input).toHaveValue('someday');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(t('ui.datePicker.invalid', { example: formatDate(TODAY) }));
    await user.clear(input);
    await user.type(input, '10/01/2026');
    await user.tab();
    expect(input).toHaveAccessibleDescription(t('ui.datePicker.tooEarly', { min: formatDate(TODAY) }));
    await user.clear(input);
    await user.tab();
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('the calendar button opens a calendar on the chosen day; a pick commits, closes and refocuses the button', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Controlled initial="2026-10-20" onChange={onChange} />);
    const button = screen.getByRole('button', { name: t('ui.datePicker.choose') });
    await user.click(button);
    const dialog = await screen.findByRole('dialog', { name: label });
    const chosen = screen.getByRole('button', { name: formatDate('2026-10-20', 'full') });
    expect(dialog).toContainElement(chosen);
    expect(chosen).toHaveFocus();
    await user.keyboard('{ArrowRight}{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('2026-10-21');
    expect(screen.getByRole('textbox', { name: label })).toHaveValue('Oct 21, 2026');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button).toHaveFocus();
  });
});

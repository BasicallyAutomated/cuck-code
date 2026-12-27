import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { formatTime } from '../lib/dates.ts';
import { TimeField } from './TimeField.tsx';

afterEach(cleanup);

const label = t('gallery.inputs.time.label');

function Controlled({
  initial,
  onChange,
}: {
  readonly initial: string | null;
  readonly onChange: (time: string | null) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <TimeField
      label={label}
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

describe('TimeField', () => {
  it('shows the value the locale’s way and reads typed times on blur', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Controlled initial="09:00" onChange={onChange} />);
    const input = screen.getByRole('textbox', { name: label });
    expect(input).toHaveValue(formatTime('09:00'));
    await user.clear(input);
    await user.type(input, '2:30 pm');
    await user.tab();
    expect(onChange).toHaveBeenLastCalledWith('14:30');
    expect(input).toHaveValue(formatTime('14:30'));
  });

  it('explains text that is not a time', async () => {
    const user = userEvent.setup();
    render(<Controlled initial={null} onChange={vi.fn()} />);
    const input = screen.getByRole('textbox', { name: label });
    await user.type(input, 'noon{Enter}');
    expect(input).toHaveAccessibleDescription(t('ui.timeField.invalid', { example: formatTime('14:30') }));
  });

  it('ArrowUp and ArrowDown step by the step', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Controlled initial="09:00" onChange={onChange} />);
    await user.click(screen.getByRole('textbox', { name: label }));
    await user.keyboard('{ArrowUp}');
    expect(onChange).toHaveBeenLastCalledWith('09:15');
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(onChange).toHaveBeenLastCalledWith('08:45');
  });
});

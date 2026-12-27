import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { NumberFieldFormat } from '../types.ts';
import { NumberField } from './NumberField.tsx';

afterEach(cleanup);

const label = t('gallery.inputs.seats');

function Controlled({ initial, format }: { readonly initial: number | null; readonly format?: NumberFieldFormat }) {
  const [value, setValue] = useState(initial);
  return (
    <NumberField
      label={label}
      value={value}
      onChange={setValue}
      min={1}
      max={50}
      {...(format === undefined ? {} : { format })}
    />
  );
}

describe('NumberField', () => {
  it('is a spinbutton the arrow keys step, kept within min and max', async () => {
    const user = userEvent.setup();
    render(<Controlled initial={49} />);
    const input = screen.getByRole('textbox', { name: label });
    await user.click(input);
    await user.keyboard('{ArrowUp}');
    expect(input).toHaveValue('50');
    await user.keyboard('{ArrowUp}');
    expect(input).toHaveValue('50');
    await user.keyboard('{ArrowDown}');
    expect(input).toHaveValue('49');
  });

  it('has named step buttons outside the tab order', async () => {
    const user = userEvent.setup();
    render(<Controlled initial={5} />);
    const increase = screen.getByRole('button', { name: t('ui.numberField.increment') });
    const decrease = screen.getByRole('button', { name: t('ui.numberField.decrement') });
    expect(increase).toHaveAttribute('tabindex', '-1');
    expect(decrease).toHaveAttribute('tabindex', '-1');
    await user.click(increase);
    expect(screen.getByRole('textbox', { name: label })).toHaveValue('6');
  });

  it('writes a currency amount in the catalog locale', () => {
    render(<Controlled initial={1250} format={{ kind: 'currency', currency: 'USD' }} />);
    expect(screen.getByRole('textbox', { name: label })).toHaveValue('$1,250.00');
  });
});

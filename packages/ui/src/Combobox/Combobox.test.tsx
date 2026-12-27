import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { ComboboxOption } from '../types.ts';
import { Combobox } from './Combobox.tsx';

afterEach(cleanup);

const zones: readonly ComboboxOption[] = [
  { value: 'berlin', label: t('gallery.inputs.timezone.options.berlin') },
  { value: 'london', label: t('gallery.inputs.timezone.options.london') },
  { value: 'tokyo', label: t('gallery.inputs.timezone.options.tokyo') },
];
const label = t('gallery.inputs.timezone.label');

function Single({ onChange }: { readonly onChange: (value: string | null) => void }) {
  const [value, setValue] = useState<string | null>(null);
  return (
    <Combobox
      label={label}
      options={zones}
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

describe('Combobox', () => {
  it('filters as the user types; arrow keys and Enter pick; the input then shows the choice', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Single onChange={onChange} />);
    const input = screen.getByRole('combobox', { name: label });
    await user.type(input, 'lo');
    const listbox = await screen.findByRole('listbox');
    expect(
      within(listbox)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual([t('gallery.inputs.timezone.options.london')]);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('london');
    expect(input).toHaveValue(t('gallery.inputs.timezone.options.london'));
  });

  it('says so when nothing matches', async () => {
    const user = userEvent.setup();
    render(<Single onChange={vi.fn()} />);
    await user.type(screen.getByRole('combobox', { name: label }), 'zzz');
    expect(await screen.findByText(t('ui.combobox.empty'))).toBeInTheDocument();
  });

  it('async: reports the query, shows the loading line, and lists the given results unfiltered', async () => {
    const user = userEvent.setup();
    const onQueryChange = vi.fn();
    const { rerender } = render(
      <Combobox label={label} options={[]} loading onQueryChange={onQueryChange} value={null} onChange={vi.fn()} />,
    );
    await user.type(screen.getByRole('combobox', { name: label }), 'x');
    expect(onQueryChange).toHaveBeenLastCalledWith('x');
    expect(await screen.findByText(t('ui.combobox.loading'))).toBeInTheDocument();
    rerender(<Combobox label={label} options={zones} onQueryChange={onQueryChange} value={null} onChange={vi.fn()} />);
    // "x" matches none of the labels, but async results are the caller's: all three show.
    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect(screen.queryByText(t('ui.combobox.loading'))).toBeNull();
  });

  it('multiple: shows chips; a chip button removes its value', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Combobox multiple label={label} options={zones} value={['berlin', 'tokyo']} onChange={onChange} />);
    const remove = screen.getByRole('button', {
      name: t('ui.chip.remove', { label: t('gallery.inputs.timezone.options.tokyo') }),
    });
    await user.click(remove);
    act(() => undefined);
    expect(onChange).toHaveBeenLastCalledWith(['berlin']);
  });
});

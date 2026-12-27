import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { ThemeOption } from '../../types.ts';
import { ThemePicker } from './ThemePicker.tsx';

afterEach(cleanup);

const THEMES: readonly ThemeOption[] = [
  { id: 'default', name: t('gallery.personalize.themePicker.default') },
  {
    id: 'dusk',
    name: t('gallery.personalize.themePicker.dusk'),
    description: t('gallery.personalize.themePicker.duskDescription'),
  },
];

function Harness({ onChange }: { readonly onChange: (id: string) => void }) {
  const [value, setValue] = useState('default');
  return (
    <ThemePicker
      label={t('gallery.personalize.themePicker.label')}
      value={value}
      themes={THEMES}
      onChange={(id) => {
        setValue(id);
        onChange(id);
      }}
    />
  );
}

describe('ThemePicker', () => {
  it('is a labelled radio group of theme cards, named and described by each theme', async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    expect(screen.getByRole('radiogroup', { name: t('gallery.personalize.themePicker.label') })).toBeVisible();
    const dusk = screen.getByRole('radio', { name: t('gallery.personalize.themePicker.dusk') });
    expect(dusk).toHaveAccessibleDescription(t('gallery.personalize.themePicker.duskDescription'));
    expect(screen.getByRole('radio', { name: t('gallery.personalize.themePicker.default') })).toBeChecked();
    await userEvent.click(dusk);
    expect(onChange).toHaveBeenCalledWith('dusk');
    expect(dusk).toBeChecked();
  });
});

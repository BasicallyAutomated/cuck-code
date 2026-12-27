import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { TextSizeStep } from '../../types.ts';
import { TextSizeControl } from './TextSizeControl.tsx';

afterEach(cleanup);

type Size = 'default' | 'large' | 'largest';
const STEPS: readonly TextSizeStep<Size>[] = [
  { value: 'default', label: t('gallery.personalize.textSizeControl.default'), scale: 1 },
  { value: 'large', label: t('gallery.personalize.textSizeControl.large'), scale: 1.25 },
  { value: 'largest', label: t('gallery.personalize.textSizeControl.largest'), scale: 1.5 },
];

function Harness({ onChange }: { readonly onChange: (value: Size) => void }) {
  const [value, setValue] = useState<Size>('default');
  return (
    <TextSizeControl
      label={t('gallery.personalize.textSizeControl.label')}
      value={value}
      steps={STEPS}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

describe('TextSizeControl', () => {
  it('is a labelled radio group of named steps, with a sample line', async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    expect(screen.getByRole('radiogroup', { name: t('gallery.personalize.textSizeControl.label') })).toBeVisible();
    expect(screen.getByRole('radio', { name: t('gallery.personalize.textSizeControl.default') })).toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: t('gallery.personalize.textSizeControl.largest') }));
    expect(onChange).toHaveBeenCalledWith('largest');
    expect(screen.getByRole('radio', { name: t('gallery.personalize.textSizeControl.largest') })).toBeChecked();
    expect(screen.getByText(t('ui.personalize.textSize.sample'))).toBeInTheDocument();
  });

  it('moves and chooses with the arrow keys', async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    screen.getByRole('radio', { name: t('gallery.personalize.textSizeControl.default') }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('large');
  });
});

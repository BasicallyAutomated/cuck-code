import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { OtpField } from './OtpField.tsx';

afterEach(cleanup);

const label = t('gallery.inputs.otp.label');

function Controlled({ onComplete }: { readonly onComplete: (code: string) => void }) {
  const [value, setValue] = useState('');
  return <OtpField label={label} value={value} onChange={setValue} onComplete={onComplete} length={4} />;
}

describe('OtpField', () => {
  it('renders one named box per character in a labelled group, the first one autofillable', () => {
    render(<Controlled onComplete={vi.fn()} />);
    expect(screen.getByRole('group', { name: label })).toBeInTheDocument();
    const boxes = screen.getAllByRole('textbox');
    expect(boxes).toHaveLength(4);
    expect(boxes[0]).toHaveAttribute('autocomplete', 'one-time-code');
    expect(boxes[0]).toHaveAccessibleName(label);
    expect(boxes[1]).toHaveAccessibleName(t('ui.otpField.slot', { index: '2', count: '4' }));
  });

  it('typing advances box by box; a pasted code fills every box and completes', async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn();
    render(<Controlled onComplete={onComplete} />);
    const boxes = screen.getAllByRole('textbox');
    const [first] = boxes;
    if (first === undefined) throw new Error('no boxes');
    await user.click(first);
    await user.keyboard('1');
    expect(boxes[1]).toHaveFocus();
    await user.click(first);
    await user.paste('4821');
    expect(boxes.map((box) => (box as HTMLInputElement).value)).toEqual(['4', '8', '2', '1']);
    expect(onComplete).toHaveBeenCalledWith('4821');
  });
});

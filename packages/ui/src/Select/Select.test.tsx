import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CopyText } from '../../../../src/copy/index.ts';
import { Select } from './Select.tsx';

afterEach(cleanup);

const c = (text: string): CopyText => text as CopyText;
const options = [
  { value: 'a', label: c('Alpha') },
  { value: 'b', label: c('Beta') },
];
const letter = c('Letter');

describe('Select', () => {
  it('reports the chosen option to the latest onChange, even after a re-render with a new callback', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<Select label={letter} value="a" options={options} onChange={first} />);
    rerender(<Select label={letter} value="a" options={options} onChange={second} />);
    fireEvent.change(screen.getByLabelText('Letter'), { target: { value: 'b' } });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith('b');
  });

  it('does not re-render for a new callback alone (the open popup would close)', () => {
    const { rerender } = render(<Select label={letter} value="a" options={options} onChange={() => undefined} />);
    const before = screen.getByLabelText('Letter');
    rerender(<Select label={letter} value="a" options={[...options]} onChange={() => undefined} />);
    expect(screen.getByLabelText('Letter')).toBe(before);
  });
});

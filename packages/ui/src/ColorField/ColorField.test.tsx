import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { ColorField } from './ColorField.tsx';

afterEach(cleanup);

const label = t('gallery.color.colorField.label');
// Test data for the control's own value handling (not a design value).
const UPPER = '#AABBCC';
const LOWER = '#aabbcc';
const SHORT = '#abc';
const PICKED = '#112233';

describe('ColorField', () => {
  it('is a labelled native colour input showing its value, lowercase', () => {
    render(<ColorField label={label} value={UPPER} onChange={() => undefined} />);
    const input = screen.getByLabelText(label);
    expect(input).toHaveAttribute('type', 'color');
    expect(input).toHaveValue(LOWER);
    expect(screen.getByText(LOWER)).toBeInTheDocument();
  });

  it('expands #rgb for the native control', () => {
    render(<ColorField label={label} value={SHORT} onChange={() => undefined} />);
    expect(screen.getByLabelText(label)).toHaveValue(LOWER);
  });

  it('reports picks as lowercase #rrggbb', () => {
    const onChange = vi.fn();
    render(<ColorField label={label} value={LOWER} onChange={onChange} />);
    fireEvent.input(screen.getByLabelText(label), { target: { value: PICKED } });
    expect(onChange).toHaveBeenCalledWith(PICKED);
  });

  it('wires description and error like every field', () => {
    render(
      <ColorField
        label={label}
        description={t('gallery.color.colorField.description')}
        error={t('gallery.color.colorField.error')}
        value={LOWER}
        onChange={() => undefined}
      />,
    );
    const input = screen.getByLabelText(label);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(
      `${t('gallery.color.colorField.description')} ${t('gallery.color.colorField.error')}`,
    );
  });
});

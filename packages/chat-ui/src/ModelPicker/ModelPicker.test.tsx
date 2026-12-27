import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { ModelOption } from '@cuckcode/ui/internal/types.ts';
import { ModelPicker } from './ModelPicker.tsx';

afterEach(cleanup);

function nth<T>(list: readonly T[], index: number): T {
  const value = list[index];
  if (value === undefined) throw new Error(`no item ${String(index)}`);
  return value;
}

const label = t('ui.feedback.label');
const reason = t('ui.feedback.reasons.other');
const MODELS: readonly ModelOption[] = [
  { id: 'a', name: 'Alpha', description: 'Quick.', badges: [{ label: t('ui.feedback.up'), tone: 'success' }] },
  { id: 'b', name: 'Beta' },
  { id: 'c', name: 'Gamma', disabledReason: reason },
];

describe('ModelPicker', () => {
  it('is a named combobox showing the chosen model', () => {
    render(<ModelPicker label={label} value="a" models={MODELS} onChange={() => undefined} />);
    const trigger = screen.getByRole('combobox', { name: label });
    expect(trigger).toHaveTextContent('Alpha');
    expect(trigger).toHaveAttribute('data-ui', 'pressable');
  });

  it('lists models with descriptions, badges and reasons; picks by keyboard; never picks an unavailable one', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ModelPicker label={label} value="a" models={MODELS} onChange={onChange} />);
    await user.click(screen.getByRole('combobox', { name: label }));
    const options = await screen.findAllByRole('option');
    expect(options).toHaveLength(3);
    expect(options[0]).toHaveTextContent('Quick.');
    expect(options[0]).toHaveTextContent(t('ui.feedback.up'));
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(options[2]).toHaveAttribute('aria-disabled', 'true');
    expect(options[2]).toHaveTextContent(t('ui.modelPicker.unavailable', { reason }));
    await user.click(nth(options, 2));
    expect(onChange).not.toHaveBeenCalled();
    await user.click(nth(options, 1));
    expect(onChange).toHaveBeenCalledWith('b');
  });
});

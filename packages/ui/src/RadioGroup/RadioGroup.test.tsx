import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { RadioGroup } from './RadioGroup.tsx';

afterEach(cleanup);

type Plan = 'free' | 'team' | 'enterprise';

const options = [
  { value: 'free', label: t('gallery.inputs.plan.free'), description: t('gallery.inputs.plan.freeHelp') },
  { value: 'team', label: t('gallery.inputs.plan.team') },
  { value: 'enterprise', label: t('gallery.inputs.plan.enterprise'), disabled: true },
] as const;

function Controlled({ onChange }: { readonly onChange?: (value: Plan) => void }) {
  const [value, setValue] = useState<Plan | null>('free');
  return (
    <RadioGroup<Plan>
      label={t('gallery.inputs.plan.label')}
      value={value}
      options={options}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

describe('RadioGroup', () => {
  it('is a radio group named by its label, each radio named by its own label and description', () => {
    render(<Controlled />);
    const group = screen.getByRole('radiogroup', { name: t('gallery.inputs.plan.label') });
    expect(group).toBeInTheDocument();
    const free = screen.getByRole('radio', { name: t('gallery.inputs.plan.free') });
    expect(free).toHaveAttribute('aria-checked', 'true');
    expect(free).toHaveAccessibleDescription(t('gallery.inputs.plan.freeHelp'));
    expect(screen.getByRole('radio', { name: t('gallery.inputs.plan.enterprise') })).toBeDisabled();
  });

  it('arrow keys move and select; Tab enters at the checked radio only', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    await user.tab();
    const free = screen.getByRole('radio', { name: t('gallery.inputs.plan.free') });
    expect(free).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    const team = screen.getByRole('radio', { name: t('gallery.inputs.plan.team') });
    expect(team).toHaveFocus();
    expect(team).toHaveAttribute('aria-checked', 'true');
    expect(onChange).toHaveBeenLastCalledWith('team');
  });

  it('a click on the label selects its radio', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    await user.click(screen.getByText(t('gallery.inputs.plan.team')));
    expect(screen.getByRole('radio', { name: t('gallery.inputs.plan.team') })).toHaveAttribute('aria-checked', 'true');
  });

  it('wires the error to the group', () => {
    render(
      <RadioGroup<Plan>
        label={t('gallery.inputs.plan.label')}
        error={t('gallery.inputs.form.planError')}
        value={null}
        options={options}
        onChange={vi.fn()}
      />,
    );
    const group = screen.getByRole('radiogroup');
    expect(group).toHaveAttribute('aria-invalid', 'true');
    expect(group).toHaveAccessibleDescription(t('gallery.inputs.form.planError'));
  });
});

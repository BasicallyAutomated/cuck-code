import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { RadioGroup } from '../RadioGroup/RadioGroup.tsx';
import { TextField } from '../TextField/TextField.tsx';
import { ErrorSummary } from './ErrorSummary.tsx';

afterEach(cleanup);

const nameError = t('gallery.inputs.form.nameError');
const planError = t('gallery.inputs.form.planError');

describe('ErrorSummary', () => {
  it('is an alert with a heading and one link per error; a link focuses its field', async () => {
    const user = userEvent.setup();
    render(
      <>
        <ErrorSummary
          errors={[
            { fieldId: 'name', message: nameError },
            { fieldId: 'plan', message: planError },
          ]}
        />
        <TextField id="name" label={t('gallery.inputs.form.name')} error={nameError} value="" onChange={vi.fn()} />
        <RadioGroup
          id="plan"
          label={t('gallery.inputs.form.plan')}
          error={planError}
          value={null}
          onChange={vi.fn()}
          options={[
            { value: 'free', label: t('gallery.inputs.plan.free') },
            { value: 'team', label: t('gallery.inputs.plan.team') },
          ]}
        />
      </>,
    );
    const alert = screen.getByRole('alert');
    expect(alert).toContainElement(screen.getByRole('heading', { level: 2, name: t('ui.errorSummary.title') }));
    await user.click(screen.getByRole('link', { name: nameError }));
    expect(screen.getByRole('textbox', { name: t('gallery.inputs.form.name') })).toHaveFocus();
    // A group's link lands on its first control.
    await user.click(screen.getByRole('link', { name: planError }));
    expect(screen.getByRole('radio', { name: t('gallery.inputs.plan.free') })).toHaveFocus();
  });

  it('takes a title and a heading level', () => {
    render(<ErrorSummary title={t('gallery.inputs.form.title')} headingLevel={3} errors={[]} />);
    expect(screen.getByRole('heading', { level: 3, name: t('gallery.inputs.form.title') })).toBeInTheDocument();
  });
});

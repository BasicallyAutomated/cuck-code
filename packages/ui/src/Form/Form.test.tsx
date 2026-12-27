import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { FormFieldError } from '../types.ts';
import { Button } from '../Button/Button.tsx';
import { TextField } from '../TextField/TextField.tsx';
import { Form } from './Form.tsx';

afterEach(cleanup);

const nameLabel = t('gallery.inputs.form.name');
const nameError = t('gallery.inputs.form.nameError');

function Profile({ onSaved }: { readonly onSaved: () => void }) {
  const [name, setName] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const error = errors.find((candidate) => candidate.fieldId === 'name')?.message;
  return (
    <Form
      label={t('gallery.inputs.captions.form')}
      errors={errors}
      onSubmit={() => {
        const next = name.trim() === '' ? [{ fieldId: 'name', message: nameError }] : [];
        setErrors(next);
        if (next.length === 0) onSaved();
      }}
    >
      <TextField
        id="name"
        label={nameLabel}
        value={name}
        onChange={setName}
        {...(error === undefined ? {} : { error })}
      />
      <Button type="submit">{t('gallery.inputs.form.submit')}</Button>
    </Form>
  );
}

describe('Form', () => {
  it('is a named form; a failed submit shows the summary and focuses it, the field shows its error', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    render(<Profile onSaved={onSaved} />);
    expect(screen.getByRole('form', { name: t('gallery.inputs.captions.form') })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(screen.getByRole('button', { name: t('gallery.inputs.form.submit') }));
    const summary = screen.getByRole('alert').parentElement;
    expect(summary).toHaveFocus();
    expect(screen.getByRole('textbox', { name: nameLabel })).toHaveAccessibleDescription(nameError);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('typing does not steal focus back to the summary; a good submit clears it', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    render(<Profile onSaved={onSaved} />);
    await user.click(screen.getByRole('button', { name: t('gallery.inputs.form.submit') }));
    await user.click(screen.getByRole('link', { name: nameError }));
    const field = screen.getByRole('textbox', { name: nameLabel });
    await user.type(field, 'Robin');
    expect(field).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onSaved).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

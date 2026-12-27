import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { FormFieldError } from '../types.ts';
import { TextField } from '../TextField/TextField.tsx';
import { FormDialog } from './FormDialog.tsx';

afterEach(cleanup);

function Harness({ onSave, pending = false }: { readonly onSave: (name: string) => void; readonly pending?: boolean }) {
  const [open, setOpen] = useState(true);
  const [name, setName] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const nameError = errors[0]?.message;
  return (
    <FormDialog
      open={open}
      onOpenChange={setOpen}
      title={t('gallery.agents.sample.dialog.title')}
      submitLabel={t('gallery.agents.sample.dialog.submit')}
      pending={pending}
      errors={errors}
      onSubmit={() => {
        if (name === '') {
          setErrors([{ fieldId: 'name', message: t('gallery.agents.sample.dialog.nameError') }]);
          return;
        }
        setErrors([]);
        onSave(name);
      }}
    >
      <TextField
        id="name"
        label={t('gallery.agents.sample.dialog.name')}
        value={name}
        onChange={setName}
        {...(nameError === undefined ? {} : { error: nameError })}
      />
    </FormDialog>
  );
}

describe('FormDialog', () => {
  it('validates on submit from the footer, then submits with Enter in a field', async () => {
    const save = vi.fn();
    render(<Harness onSave={save} />);
    const user = userEvent.setup();
    expect(screen.getByRole('dialog', { name: t('gallery.agents.sample.dialog.title') })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('gallery.agents.sample.dialog.submit') }));
    expect(save).not.toHaveBeenCalled();
    expect(await screen.findByRole('heading', { level: 3 })).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: t('gallery.agents.sample.dialog.name') }), 'Linear{Enter}');
    expect(save).toHaveBeenCalledWith('Linear');
  });

  it('ignores a submit while pending', async () => {
    const save = vi.fn();
    render(<Harness onSave={save} pending />);
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox', { name: t('gallery.agents.sample.dialog.name') }), 'Linear{Enter}');
    expect(save).not.toHaveBeenCalled();
  });

  it('closes with Cancel', async () => {
    render(<Harness onSave={vi.fn()} />);
    await userEvent.setup().click(screen.getByRole('button', { name: t('ui.confirm.cancel') }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

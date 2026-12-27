import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { FieldsDialog } from './FieldsDialog.tsx';

afterEach(cleanup);

const FIELDS = [
  { key: 'name', label: t('gallery.agents.sample.dialog.name'), required: t('gallery.agents.sample.dialog.nameError') },
  { key: 'notes', label: t('gallery.agents.sample.fieldsNotes'), rows: 3 },
] as const;

describe('FieldsDialog', () => {
  it('draws a field per description, checks the required ones on submit and hands back every value', async () => {
    const submit = vi.fn();
    render(
      <FieldsDialog<'name' | 'notes'>
        idPrefix="kb"
        title={t('gallery.agents.sample.dialog.title')}
        submitLabel={t('gallery.agents.sample.dialog.submit')}
        fields={FIELDS}
        initial={{ notes: 'Kept' }}
        pending={false}
        onSubmit={submit}
        onClose={vi.fn()}
      />,
    );
    const user = userEvent.setup();
    const name = screen.getByRole('textbox', { name: t('gallery.agents.sample.dialog.name') });
    expect(name).toHaveAttribute('id', 'kb-name');
    expect(screen.getByRole('textbox', { name: t('gallery.agents.sample.fieldsNotes') })).toHaveValue('Kept');
    await user.click(screen.getByRole('button', { name: t('gallery.agents.sample.dialog.submit') }));
    expect(submit).not.toHaveBeenCalled();
    expect(screen.getAllByText(t('gallery.agents.sample.dialog.nameError')).length).toBeGreaterThan(0);
    await user.type(name, 'Handbook');
    expect(name).not.toHaveAttribute('aria-invalid', 'true');
    await user.click(screen.getByRole('button', { name: t('gallery.agents.sample.dialog.submit') }));
    expect(submit).toHaveBeenCalledWith({ name: 'Handbook', notes: 'Kept' });
  });

  it('closes through onClose', async () => {
    const close = vi.fn();
    render(
      <FieldsDialog<'name' | 'notes'>
        idPrefix="kb"
        title={t('gallery.agents.sample.dialog.title')}
        submitLabel={t('gallery.agents.sample.dialog.submit')}
        fields={FIELDS}
        pending={false}
        onSubmit={vi.fn()}
        onClose={close}
      />,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: t('ui.confirm.cancel') }));
    expect(close).toHaveBeenCalledOnce();
  });

  it('a field with options is a Select that starts at the first option and submits the chosen value', async () => {
    const submit = vi.fn();
    render(
      <FieldsDialog<'name' | 'kind'>
        idPrefix="kb"
        title={t('gallery.agents.sample.dialog.title')}
        submitLabel={t('gallery.agents.sample.dialog.submit')}
        fields={[
          { key: 'name', label: t('gallery.agents.sample.dialog.name') },
          {
            key: 'kind',
            label: t('gallery.agents.sample.fieldsNotes'),
            options: [
              { value: 'a', label: t('gallery.agents.sample.edit') },
              { value: 'b', label: t('gallery.agents.sample.remove') },
            ],
          },
        ]}
        initial={{ name: 'Handbook' }}
        pending={false}
        onSubmit={submit}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('combobox', { name: t('gallery.agents.sample.fieldsNotes') })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: t('gallery.agents.sample.dialog.submit') }));
    expect(submit).toHaveBeenCalledWith({ name: 'Handbook', kind: 'a' });
  });
});

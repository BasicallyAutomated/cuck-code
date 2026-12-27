import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import userEvent from '@testing-library/user-event';
import { InviteForm } from './InviteForm.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

const ROLES = [
  { value: 'member', label: c('Member') },
  { value: 'admin', label: c('Admin') },
];

describe('InviteForm', () => {
  it('refuses an empty list and names malformed addresses', async () => {
    const onSubmit = vi.fn();
    render(<InviteForm roles={ROLES} defaultRoleId="member" onSubmit={onSubmit} />);
    await userEvent.click(screen.getByRole('button', { name: t('ui.work.invite.submit') }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getAllByText(t('ui.work.invite.missing')).length).toBeGreaterThan(0);
    await userEvent.type(screen.getByRole('textbox', { name: t('ui.work.invite.emails') }), 'nope{Enter}');
    await userEvent.click(screen.getByRole('button', { name: t('ui.work.invite.submit') }));
    expect(screen.getAllByText(t('ui.work.invite.invalid', { emails: 'nope' })).length).toBeGreaterThan(0);
  });

  it('submits the addresses with the chosen role', async () => {
    const onSubmit = vi.fn();
    render(<InviteForm roles={ROLES} defaultRoleId="member" onSubmit={onSubmit} />);
    await userEvent.type(screen.getByRole('textbox', { name: t('ui.work.invite.emails') }), 'a@b.example{Enter}');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: t('ui.work.invite.role') }), 'admin');
    await userEvent.click(screen.getByRole('button', { name: t('ui.work.invite.submit') }));
    expect(onSubmit).toHaveBeenCalledWith({ emails: ['a@b.example'], roleId: 'admin' });
  });
});

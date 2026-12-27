import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import userEvent from '@testing-library/user-event';
import { AddMembersDialog } from './AddMembersDialog.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

const ROLES = [{ value: 'member', label: c('Member') }];
const people = () => ({
  label: c('People in Acme'),
  people: [{ id: 'p1', name: 'Mateo García' }],
  onQueryChange: vi.fn(),
  roles: ROLES,
  defaultRoleId: 'member',
  onSubmit: vi.fn(),
});

describe('AddMembersDialog', () => {
  it('offers the organisation’s people only, without invitations', () => {
    render(<AddMembersDialog open onOpenChange={vi.fn()} title={c('Add people')} people={people()} />);
    expect(screen.getByRole('dialog', { name: 'Add people' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'People in Acme' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: t('ui.work.addMembers.mode') })).not.toBeInTheDocument();
  });

  it('switches to invitations by email', async () => {
    const onSubmit = vi.fn();
    render(
      <AddMembersDialog
        open
        onOpenChange={vi.fn()}
        title={c('Add people')}
        people={people()}
        invite={{ roles: ROLES, defaultRoleId: 'member', onSubmit }}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: t('ui.work.addMembers.email') }));
    await userEvent.type(
      screen.getByRole('textbox', { name: t('ui.work.invite.emails') }),
      'dana@partner.example{Enter}',
    );
    await userEvent.click(screen.getByRole('button', { name: t('ui.work.invite.submit') }));
    expect(onSubmit).toHaveBeenCalledWith({ emails: ['dana@partner.example'], roleId: 'member' });
  });
});

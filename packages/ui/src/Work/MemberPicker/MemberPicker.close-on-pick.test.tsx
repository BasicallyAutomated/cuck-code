/**
 * A pick closes MemberPicker's list of people (the walk of accounts phase 3, on a phone: the open list stayed over the
 * role and Share after a pick, until the person found a way to close it). Picking from the list as it opens, without a
 * search, is the case Base UI keeps open for `multiple`; the field opens it again for the next person.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import { AddMembersDialog } from '../AddMembersDialog/AddMembersDialog.tsx';
import { MemberPicker } from './MemberPicker.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

const ROLES = [{ value: 'member', label: c('Member') }];
const PEOPLE = [
  { id: 'p1', name: 'Mateo García', detail: 'mateo@acme.example' },
  { id: 'p2', name: 'Alex Chen' },
];

/** Opens the list with the field's toggle, picks `name` from it, and waits for the list to close. */
async function pickFromList(name: RegExp): Promise<void> {
  await userEvent.click(screen.getByRole('button', { name: t('ui.combobox.toggle') }));
  await userEvent.click(await screen.findByRole('option', { name }));
  await waitFor(() => {
    expect(screen.queryByRole('listbox')).toBeNull();
  });
}

describe('MemberPicker: a pick closes the list', () => {
  it('closes after each pick from the list; the field opens it again; both are added', async () => {
    const onSubmit = vi.fn();
    render(
      <MemberPicker
        label={c('People')}
        people={PEOPLE}
        onQueryChange={vi.fn()}
        roles={ROLES}
        defaultRoleId="member"
        onSubmit={onSubmit}
      />,
    );
    await pickFromList(/Alex Chen/);
    expect(screen.getByRole('button', { name: t('ui.chip.remove', { label: 'Alex Chen' }) })).toBeInTheDocument();
    await pickFromList(/Mateo García/);
    await userEvent.click(screen.getByRole('button', { name: t('ui.work.memberPicker.submit') }));
    expect(onSubmit).toHaveBeenCalledWith({ ids: ['p2', 'p1'], roleId: 'member' });
  });

  it('in AddMembersDialog (the organisation’s Add members and a project’s Share): the role and Add are in view', async () => {
    render(
      <AddMembersDialog
        open
        onOpenChange={vi.fn()}
        title={c('Share Tiny math')}
        people={{
          label: c('People'),
          people: PEOPLE,
          onQueryChange: vi.fn(),
          roles: ROLES,
          defaultRoleId: 'member',
          onSubmit: vi.fn(),
          submitLabel: c('Share'),
        }}
      />,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Share Tiny math' });
    await pickFromList(/Mateo García/);
    expect(within(dialog).getByRole('button', { name: 'Share' })).toBeVisible();
  });
});

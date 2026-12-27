import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import userEvent from '@testing-library/user-event';
import { MemberTable } from './MemberTable.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;
const AT = '2026-09-30T14:20:00.000Z';

const MEMBERS = [
  {
    id: 'a',
    name: 'Robin Park',
    email: 'robin@x.example',
    roleId: 'owner',
    roleName: 'Owner',
    joinedAt: AT,
    lastActiveAt: AT,
  },
  {
    id: 'b',
    name: 'Sam Rivera',
    email: 'sam@x.example',
    roleId: 'member',
    roleName: 'Member',
    joinedAt: AT,
    lastActiveAt: null,
  },
];

describe('MemberTable', () => {
  it('shows the chosen columns, a role select where allowed and a row menu', async () => {
    const onChange = vi.fn();
    render(
      <MemberTable
        label={c('Members')}
        members={MEMBERS}
        columns={['member', 'role', 'lastActive']}
        roles={{
          options: [
            { value: 'owner', label: c('Owner') },
            { value: 'member', label: c('Member') },
          ],
          onChange,
          canChange: (member) => member.roleId !== 'owner',
        }}
        rowActions={() => [{ id: 'remove', label: c('Remove'), onSelect: vi.fn() }]}
      />,
    );
    const table = screen.getByRole('table', { name: 'Members' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual([
      t('ui.work.members.member'),
      t('ui.work.members.role'),
      t('ui.work.members.lastActive'),
      t('ui.work.actionBar.label'),
    ]);
    expect(
      within(table).queryByRole('combobox', { name: t('ui.work.members.roleFor', { name: 'Robin Park' }) }),
    ).toBeNull();
    const select = within(table).getByRole('combobox', { name: t('ui.work.members.roleFor', { name: 'Sam Rivera' }) });
    await userEvent.selectOptions(select, 'owner');
    expect(onChange).toHaveBeenCalledWith(MEMBERS[1], 'owner');
    expect(within(table).getByText(t('ui.work.members.never'))).toBeInTheDocument();
    expect(within(table).getAllByRole('button', { name: /Actions for/ })).toHaveLength(2);
  });
});

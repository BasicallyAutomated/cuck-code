/**
 * MemberPicker with nothing to choose but the people (accounts phase 5: a machine assigned to people has no role): with
 * one role, or none, there is no role field, and everyone added gets `defaultRoleId`; with two or more the field is
 * there as before.
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import { MemberPicker } from './MemberPicker.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

const PEOPLE = [
  { id: 'p1', name: 'Mateo García', detail: 'mateo@acme.example' },
  { id: 'p2', name: 'Alex Chen' },
];

function renderPicker(roles: readonly { readonly value: string; readonly label: CopyText }[]) {
  const onSubmit = vi.fn();
  render(
    <MemberPicker
      label={c('People')}
      people={PEOPLE}
      onQueryChange={vi.fn()}
      roles={roles}
      defaultRoleId="use"
      onSubmit={onSubmit}
      submitLabel={c('Assign')}
    />,
  );
  return onSubmit;
}

describe('MemberPicker with one role or none', () => {
  it.each([
    ['one role', [{ value: 'use', label: c('Uses it') }]],
    ['no role', []],
  ])('has no role field and adds with the default role (%s)', async (_name, roles) => {
    const onSubmit = renderPicker(roles);
    expect(screen.queryByRole('combobox', { name: t('ui.work.memberPicker.role') })).toBeNull();
    expect(screen.queryByText(t('ui.work.memberPicker.role'))).toBeNull();
    await userEvent.click(screen.getByRole('combobox', { name: 'People' }));
    await userEvent.click(await screen.findByRole('option', { name: /Alex Chen/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Assign' }));
    expect(onSubmit).toHaveBeenCalledWith({ ids: ['p2'], roleId: 'use' });
  });

  it('keeps the role field with two roles', () => {
    renderPicker([
      { value: 'use', label: c('Uses it') },
      { value: 'admin', label: c('Runs it') },
    ]);
    expect(screen.getByText(t('ui.work.memberPicker.role'))).toBeInTheDocument();
  });
});

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import userEvent from '@testing-library/user-event';
import { MemberPicker } from './MemberPicker.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

const ROLES = [
  { value: 'member', label: c('Member') },
  { value: 'viewer', label: c('Viewer') },
];
const PEOPLE = [
  { id: 'p1', name: 'Mateo García', detail: 'mateo@acme.example' },
  { id: 'p2', name: 'Alex Chen' },
];

describe('MemberPicker', () => {
  it('refuses to add nobody', async () => {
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
    await userEvent.click(screen.getByRole('button', { name: t('ui.work.memberPicker.submit') }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getAllByText(t('ui.work.memberPicker.missing')).length).toBeGreaterThan(0);
  });

  it('searches through the caller and adds the chosen people with the role', async () => {
    const onSubmit = vi.fn();
    const onQueryChange = vi.fn();
    render(
      <MemberPicker
        label={c('People')}
        people={PEOPLE}
        onQueryChange={onQueryChange}
        roles={ROLES}
        defaultRoleId="member"
        onSubmit={onSubmit}
        submitLabel={c('Add to project')}
      />,
    );
    await userEvent.type(screen.getByRole('combobox', { name: 'People' }), 'mat');
    expect(onQueryChange).toHaveBeenLastCalledWith('mat');
    await userEvent.click(await screen.findByRole('option', { name: /Mateo García/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Add to project' }));
    expect(onSubmit).toHaveBeenCalledWith({ ids: ['p1'], roleId: 'member' });
  });

  it('shows a refused add by the form', () => {
    render(
      <MemberPicker
        label={c('People')}
        people={[]}
        onQueryChange={vi.fn()}
        roles={ROLES}
        defaultRoleId="member"
        onSubmit={vi.fn()}
        error={c('That person left the organisation.')}
      />,
    );
    expect(screen.getByText('That person left the organisation.')).toBeInTheDocument();
  });
});

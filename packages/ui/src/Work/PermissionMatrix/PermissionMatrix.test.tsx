import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import userEvent from '@testing-library/user-event';
import { PermissionMatrix } from './PermissionMatrix.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

const GROUPS = [{ id: 'g', label: c('Projects'), permissions: [{ id: 'p.view', label: c('See projects') }] }];

/** Two groups, two roles: a grid of 3 rows × 2 columns. */
const GRID = [
  {
    id: 'projects',
    label: c('Projects'),
    permissions: [
      { id: 'p.view', label: c('See projects'), description: c('Projects and their tasks.') },
      { id: 'p.manage', label: c('Manage projects'), requires: ['p.view'] },
    ],
  },
  { id: 'members', label: c('Members'), permissions: [{ id: 'm.view', label: c('See members') }] },
];

const box = (role: string, permission: string) =>
  screen.getByRole('checkbox', { name: t('ui.work.permissions.toggle', { role, permission }) });

describe('PermissionMatrix', () => {
  it('says allowed or not allowed in every cell of a read-only matrix', () => {
    render(
      <PermissionMatrix
        label={c('Roles')}
        roles={[
          { id: 'admin', name: 'Admin', granted: ['p.view'] },
          { id: 'guest', name: 'Guest', granted: [] },
        ]}
        groups={GROUPS}
      />,
    );
    expect(screen.getByRole('region', { name: 'Roles' })).toBeInTheDocument();
    const row = screen.getByRole('row', { name: /See projects/ });
    expect(row).toHaveTextContent(t('ui.work.permissions.allowed'));
    expect(row).toHaveTextContent(t('ui.work.permissions.notAllowed'));
  });

  it('makes the editable roles checkboxes', async () => {
    const onToggle = vi.fn();
    render(
      <PermissionMatrix
        label={c('Roles')}
        roles={[{ id: 'custom', name: 'Reviewer', granted: [] }]}
        groups={GROUPS}
        onToggle={onToggle}
        isEditable={() => true}
      />,
    );
    await userEvent.click(box('Reviewer', 'See projects'));
    expect(onToggle).toHaveBeenCalledWith('custom', 'p.view', true);
  });

  it('names each permission with its description and what it needs', () => {
    render(<PermissionMatrix label={c('Roles')} roles={[{ id: 'a', name: 'A', granted: [] }]} groups={GRID} />);
    expect(screen.getByRole('rowheader', { name: /^See projects/ })).toHaveTextContent('Projects and their tasks.');
    expect(screen.getByRole('rowheader', { name: /^Manage projects/ })).toHaveTextContent(
      t('ui.work.permissions.needs', { permissions: 'See projects' }),
    );
  });

  it('leaves descriptions and needs out with details off', () => {
    render(
      <PermissionMatrix
        label={c('Roles')}
        roles={[{ id: 'a', name: 'A', granted: [] }]}
        groups={GRID}
        details={false}
      />,
    );
    expect(screen.queryByText('Projects and their tasks.')).not.toBeInTheDocument();
  });

  it('moves between editable cells with the arrows, Home and End, and toggles with Space', async () => {
    const onToggle = vi.fn();
    render(
      <PermissionMatrix
        label={c('Roles')}
        roles={[
          { id: 'one', name: 'One', granted: [] },
          { id: 'two', name: 'Two', granted: ['p.view'] },
        ]}
        groups={GRID}
        onToggle={onToggle}
        isEditable={() => true}
      />,
    );
    box('One', 'See projects').focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(box('One', 'Manage projects')).toHaveFocus();
    // Across the group boundary.
    await userEvent.keyboard('{ArrowDown}');
    expect(box('One', 'See members')).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    expect(box('One', 'See members')).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    expect(box('Two', 'See members')).toHaveFocus();
    await userEvent.keyboard('{Home}');
    expect(box('One', 'See members')).toHaveFocus();
    await userEvent.keyboard('{End}');
    expect(box('Two', 'See members')).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}{ArrowUp}');
    expect(box('Two', 'See projects')).toHaveFocus();
    await userEvent.keyboard(' ');
    expect(onToggle).toHaveBeenCalledWith('two', 'p.view', false);
  });

  it('skips locked cells and draws them disabled', async () => {
    render(
      <PermissionMatrix
        label={c('Roles')}
        roles={[{ id: 'one', name: 'One', granted: ['p.view'] }]}
        groups={GRID}
        onToggle={vi.fn()}
        isEditable={() => true}
        isLocked={(_role, permission) => permission === 'p.manage'}
      />,
    );
    expect(box('One', 'Manage projects')).toBeDisabled();
    box('One', 'See projects').focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(box('One', 'See members')).toHaveFocus();
  });
});

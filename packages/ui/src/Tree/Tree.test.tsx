import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { TreeNode } from '../types.ts';
import { Tree } from './Tree.tsx';

afterEach(cleanup);

const label = t('gallery.tree.label');
const name = (key: 'projects' | 'launch' | 'assets' | 'notes' | 'hiring' | 'archive' | 'old' | 'readme') =>
  t(`gallery.tree.${key}`);

const NODES: readonly TreeNode[] = [
  {
    id: 'projects',
    label: name('projects'),
    children: [
      {
        id: 'launch',
        label: name('launch'),
        children: [{ id: 'notes', label: name('notes') }],
      },
      { id: 'hiring', label: name('hiring'), children: [] },
    ],
  },
  { id: 'archive', label: name('archive'), children: [{ id: 'old', label: name('old'), disabled: true }] },
  { id: 'readme', label: name('readme') },
];

function Harness({ onSelect = vi.fn() }: { readonly onSelect?: (node: TreeNode) => void }) {
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <Tree
      label={label}
      nodes={NODES}
      selectedId={selected}
      onSelect={(node) => {
        setSelected(node.id);
        onSelect(node);
      }}
    />
  );
}

const item = (key: Parameters<typeof name>[0]) => screen.getByRole('treeitem', { name: name(key) });

describe('Tree', () => {
  it('is a named tree with one tab stop; items are named by their own label only', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.getByRole('tree', { name: label })).toBeInTheDocument();
    expect(screen.getAllByRole('treeitem')).toHaveLength(3);
    expect(item('projects')).toHaveAttribute('aria-expanded', 'false');
    expect(item('readme')).not.toHaveAttribute('aria-expanded');
    await user.tab();
    expect(item('projects')).toHaveFocus();
    await user.tab();
    expect(document.body).toHaveFocus();
  });

  it('Right expands then enters, Left goes to the parent then collapses; Up/Down/Home/End move', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.tab();
    await user.keyboard('{ArrowRight}');
    expect(item('projects')).toHaveAttribute('aria-expanded', 'true');
    expect(item('projects')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(item('launch')).toHaveFocus();
    expect(item('launch')).toHaveAttribute('aria-level', '2');
    await user.keyboard('{ArrowDown}');
    expect(item('hiring')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(item('projects')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(item('projects')).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('{End}');
    expect(item('readme')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(item('projects')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(item('archive')).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(item('projects')).toHaveFocus();
  });

  it('* expands every sibling; typing jumps to the next item starting with those letters', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.tab();
    await user.keyboard('*');
    expect(item('projects')).toHaveAttribute('aria-expanded', 'true');
    expect(item('archive')).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('r');
    expect(item('readme')).toHaveFocus();
    await user.keyboard('{Home}h');
    expect(item('hiring')).toHaveFocus();
  });

  it('Enter, Space and a click select; disabled items focus but never select; the chevron only toggles', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<Harness onSelect={onSelect} />);
    await user.tab();
    await user.keyboard('{End}{Enter}');
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'readme' }));
    expect(item('readme')).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByText(name('archive')));
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'archive' }));
    await user.keyboard('{ArrowRight}{ArrowRight} ');
    expect(item('old')).toHaveFocus();
    expect(item('old')).toHaveAttribute('aria-disabled', 'true');
    expect(onSelect).toHaveBeenCalledTimes(2);

    const chevron = item('projects').querySelector('[data-toggle]');
    if (!(chevron instanceof HTMLElement)) throw new Error('no chevron');
    await user.click(chevron);
    expect(item('projects')).toHaveAttribute('aria-expanded', 'true');
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it('describes a node by its count, sets an unread one semibold and draws its colour as decoration', () => {
    const { container } = render(
      <Tree
        label={label}
        nodes={[
          { id: 'inbox', label: name('projects'), count: 3, emphasis: true, tone: 'accent' },
          { id: 'none', label: name('notes'), count: 0 },
        ]}
      />,
    );
    const inbox = screen.getByRole('treeitem', { name: name('projects') });
    expect(inbox).toHaveAccessibleDescription(t('ui.countBadge.unread.other', { count: '3' }));
    expect(screen.getByRole('treeitem', { name: name('notes') })).not.toHaveAttribute('aria-describedby');
    expect(container.querySelectorAll('[aria-hidden="true"]').length).toBeGreaterThan(0);
  });
});

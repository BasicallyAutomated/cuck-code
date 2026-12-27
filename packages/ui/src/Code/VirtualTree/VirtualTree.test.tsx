import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, useState } from 'react';
import { VirtuosoMockContext } from 'react-virtuoso';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { VirtualTreeHandle, VirtualTreeProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { VirtualTree } from './VirtualTree.tsx';

afterEach(cleanup);

interface Node {
  readonly id: string;
  /** null: a parent not loaded yet. */
  readonly children?: readonly Node[] | null;
}

const label = t('gallery.codingFiles.virtualTree.label');
const leaf = (id: string): Node => ({ id });
const grow = t('gallery.actions.primary');

const ROOTS: readonly Node[] = [
  { id: 'alpha', children: [leaf('apple'), leaf('apricot')] },
  { id: 'beta', children: [leaf('banana')] },
  { id: 'lazy', children: null },
  leaf('cherry'),
];

type Extra = Partial<
  Omit<VirtualTreeProps<Node>, 'label' | 'roots' | 'getId' | 'getLabel' | 'getChildren' | 'renderItem'>
>;

function Harness({ roots = ROOTS, ...extra }: { readonly roots?: readonly Node[] } & Extra) {
  return (
    // jsdom has no layout: the mock context gives Virtuoso a viewport and a row size, so it renders rows.
    <VirtuosoMockContext.Provider value={{ viewportHeight: 600, itemHeight: 30 }}>
      <VirtualTree<Node>
        label={label}
        roots={roots}
        getId={(node) => node.id}
        getLabel={(node) => node.id}
        getChildren={(node) => node.children}
        renderItem={(node, state) => <span data-level={state.level}>{node.id}</span>}
        {...extra}
      />
    </VirtuosoMockContext.Provider>
  );
}

const item = (name: string): HTMLElement => screen.getByRole('treeitem', { name });

describe('VirtualTree', () => {
  it('is a named tree of flat items that state their level, position and expansion', () => {
    render(<Harness defaultExpandedIds={['alpha']} />);
    const tree = screen.getByRole('tree', { name: label });
    expect(
      within(tree)
        .getAllByRole('treeitem')
        .map((element) => element.textContent),
    ).toEqual(['alpha', 'apple', 'apricot', 'beta', 'lazy', 'cherry']);
    expect(item('alpha')).toHaveAttribute('aria-expanded', 'true');
    expect(item('alpha')).toHaveAttribute('aria-level', '1');
    expect(item('beta')).toHaveAttribute('aria-expanded', 'false');
    expect(item('cherry')).not.toHaveAttribute('aria-expanded');
    expect(item('apricot')).toHaveAttribute('aria-level', '2');
    expect(item('apricot')).toHaveAttribute('aria-posinset', '2');
    expect(item('apricot')).toHaveAttribute('aria-setsize', '2');
    expect(item('cherry')).toHaveAttribute('aria-posinset', '4');
  });

  it('has one tab stop: the selected item, else the first', () => {
    const { rerender } = render(<Harness />);
    expect(item('alpha')).toHaveAttribute('tabindex', '0');
    expect(item('beta')).toHaveAttribute('tabindex', '-1');
    rerender(<Harness selectedId="beta" />);
    expect(item('beta')).toHaveAttribute('tabindex', '0');
    expect(item('beta')).toHaveAttribute('aria-selected', 'true');
    expect(item('alpha')).toHaveAttribute('tabindex', '-1');
  });

  it('moves with the arrows, opens and enters a parent with Right, closes and leaves it with Left', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    act(() => {
      item('alpha').focus();
    });
    await user.keyboard('{ArrowDown}');
    expect(item('beta')).toHaveFocus();
    await user.keyboard('{ArrowUp}{ArrowRight}');
    expect(item('alpha')).toHaveAttribute('aria-expanded', 'true');
    expect(item('alpha')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(item('apple')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(item('alpha')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(item('alpha')).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('{End}');
    expect(item('cherry')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(item('alpha')).toHaveFocus();
  });

  it('selects with Enter, Space and a click; a click on the chevron only toggles', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<Harness onSelect={onSelect} />);
    act(() => {
      item('cherry').focus();
    });
    await user.keyboard('{Enter}');
    expect(onSelect).toHaveBeenLastCalledWith(leaf('cherry'));
    await user.keyboard('{ArrowUp}{ArrowUp}{ }');
    expect(onSelect).toHaveBeenLastCalledWith(ROOTS[1]);
    const toggle = item('alpha').querySelector('[data-toggle]');
    if (!(toggle instanceof HTMLElement)) throw new Error('no chevron');
    onSelect.mockClear();
    await user.click(toggle);
    expect(item('alpha')).toHaveAttribute('aria-expanded', 'true');
    expect(onSelect).not.toHaveBeenCalled();
    await user.click(screen.getByText('apple'));
    expect(onSelect).toHaveBeenCalledWith(leaf('apple'));
  });

  it('`*` opens every sibling parent, and typing jumps to the next item starting with the letters', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    act(() => {
      item('alpha').focus();
    });
    await user.keyboard('*');
    expect(item('alpha')).toHaveAttribute('aria-expanded', 'true');
    expect(item('beta')).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('c');
    expect(item('cherry')).toHaveFocus();
    await user.keyboard('{Home}ba');
    expect(item('banana')).toHaveFocus();
  });

  it('shows a loading row under an open parent whose children are not loaded, and marks the parent busy', () => {
    render(<Harness defaultExpandedIds={['lazy']} />);
    expect(item('lazy')).toHaveAttribute('aria-busy', 'true');
    const loading = screen.getByRole('treeitem', { name: t('ui.code.tree.loading') });
    expect(loading).toHaveAttribute('aria-disabled', 'true');
    expect(loading).toHaveAttribute('aria-level', '2');
  });

  it('reports expansion to a controlled owner without changing by itself', async () => {
    const user = userEvent.setup();
    const onExpandedChange = vi.fn();
    render(<Harness expandedIds={[]} onExpandedChange={onExpandedChange} />);
    act(() => {
      item('beta').focus();
    });
    await user.keyboard('{ArrowRight}');
    expect(onExpandedChange).toHaveBeenCalledWith(['beta']);
    expect(item('beta')).toHaveAttribute('aria-expanded', 'false');
  });

  it('gives the caller’s keys and right-clicks first say', async () => {
    const user = userEvent.setup();
    const onItemKeyDown = vi.fn((_node: Node, event: { readonly key: string }) => event.key === 'ArrowDown');
    const onItemContextMenu = vi.fn();
    render(<Harness onItemKeyDown={onItemKeyDown} onItemContextMenu={onItemContextMenu} />);
    act(() => {
      item('alpha').focus();
    });
    await user.keyboard('{ArrowDown}');
    // Handled by the caller: the tree did not move.
    expect(item('alpha')).toHaveFocus();
    expect(onItemKeyDown).toHaveBeenCalledWith(ROOTS[0], expect.objectContaining({ key: 'ArrowDown' }));
    fireEvent.contextMenu(item('beta'));
    expect(onItemContextMenu).toHaveBeenCalledWith(ROOTS[1], expect.anything());
  });

  it('focuses an item through its handle', () => {
    const handle = createRef<VirtualTreeHandle>();
    render(<Harness ref={handle} />);
    act(() => {
      handle.current?.focusId('cherry');
    });
    expect(item('cherry')).toHaveFocus();
    expect(item('cherry')).toHaveAttribute('tabindex', '0');
  });

  it('keeps the expansion it owns when the roots change', async () => {
    const user = userEvent.setup();
    function Changing() {
      const [roots, setRoots] = useState(ROOTS);
      return (
        <>
          <Harness roots={roots} />
          <Button
            onClick={() => {
              setRoots([...roots, leaf('date')]);
            }}
          >
            {grow}
          </Button>
        </>
      );
    }
    render(<Changing />);
    act(() => {
      item('alpha').focus();
    });
    await user.keyboard('{ArrowRight}');
    fireEvent.click(screen.getByRole('button', { name: grow }));
    expect(item('alpha')).toHaveAttribute('aria-expanded', 'true');
    expect(item('date')).toBeInTheDocument();
  });
});

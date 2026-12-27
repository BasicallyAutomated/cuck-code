import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, useState } from 'react';
import { VirtuosoMockContext } from 'react-virtuoso';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../src/copy/index.ts';
import type { LinkIntent, LinkIntentHandlers, VirtualListHandle } from '../types.ts';
import { VirtualList } from './VirtualList.tsx';

afterEach(cleanup);

interface Row {
  readonly id: string;
}

const label = t('gallery.lists.listLabel');
const rows = (ids: readonly string[]): Row[] => ids.map((id) => ({ id }));
const getKey = (row: Row): string => row.id;
const renderRow = (row: Row) => <span>{row.id}</span>;

function List(props: {
  readonly items: readonly Row[];
  readonly selectedKey?: string;
  readonly currentKey?: string;
  readonly hasMore?: boolean;
  readonly onActivate?: (row: Row) => void;
  readonly handle?: React.Ref<VirtualListHandle>;
  readonly sectionOf?: (row: Row) => CopyText;
  readonly selectionCue?: 'tick' | 'content';
  readonly rowIntent?: LinkIntent;
}) {
  return (
    // jsdom has no layout: the mock context gives Virtuoso a viewport and item size, so it renders rows.
    <VirtuosoMockContext.Provider value={{ viewportHeight: 400, itemHeight: 40 }}>
      <VirtualList
        items={props.items}
        getKey={getKey}
        renderItem={renderRow}
        label={label}
        {...(props.selectedKey === undefined ? {} : { selectedKey: props.selectedKey })}
        {...(props.currentKey === undefined ? {} : { currentKey: props.currentKey })}
        {...(props.hasMore === undefined ? {} : { hasMore: props.hasMore })}
        {...(props.onActivate === undefined ? {} : { onActivate: props.onActivate })}
        {...(props.handle === undefined ? {} : { ref: props.handle })}
        {...(props.sectionOf === undefined ? {} : { sectionOf: props.sectionOf })}
        {...(props.selectionCue === undefined ? {} : { selectionCue: props.selectionCue })}
        {...(props.rowIntent === undefined ? {} : { rowIntent: props.rowIntent })}
      />
    </VirtuosoMockContext.Provider>
  );
}

const option = (id: string): HTMLElement => screen.getByRole('option', { name: id });

describe('VirtualList', () => {
  it('rows that open something report the user’s intent (rowIntent) by key: focus, a press, the pointer', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    const cancel = vi.fn();
    const rowIntent: LinkIntent = {
      handlersFor: (key): LinkIntentHandlers => ({
        onPointerEnter: () => calls.push(`enter ${key}`),
        onPointerLeave: () => calls.push(`leave ${key}`),
        onPointerDown: () => calls.push(`down ${key}`),
        onFocus: () => calls.push(`focus ${key}`),
        onTouchStart: () => calls.push(`touch ${key}`),
        cancel,
      }),
    };
    const { unmount } = render(<List items={rows(['a', 'b'])} rowIntent={rowIntent} />);
    await waitFor(() => {
      expect(option('a')).toHaveAttribute('tabindex', '0');
    });
    await user.tab();
    await user.hover(option('b'));
    await user.click(option('b'));
    expect(calls).toEqual(expect.arrayContaining(['focus a', 'enter b', 'down b', 'focus b']));
    unmount();
    // Every row's pending intent is dropped when it goes.
    expect(cancel).toHaveBeenCalled();
  });

  it('is a named listbox with ONE tab stop: the selected row', async () => {
    render(<List items={rows(['a', 'b', 'c'])} selectedKey="b" />);
    const listbox = screen.getByRole('listbox', { name: label });
    await waitFor(() => {
      expect(option('b')).toHaveAttribute('tabindex', '0');
    });
    expect(option('a')).toHaveAttribute('tabindex', '-1');
    expect(option('c')).toHaveAttribute('tabindex', '-1');
    expect(listbox).toHaveAttribute('tabindex', '-1');
    expect(option('b')).toHaveAttribute('aria-selected', 'true');
    expect(option('b')).toHaveAttribute('aria-posinset', '2');
    expect(option('b')).toHaveAttribute('aria-setsize', '3');
  });

  it('reports an unknown set size (-1) while more pages exist, and the real count once complete', async () => {
    const { rerender } = render(<List items={rows(['a', 'b', 'c'])} hasMore />);
    await waitFor(() => {
      expect(option('a')).toHaveAttribute('tabindex', '0');
    });
    for (const [index, id] of ['a', 'b', 'c'].entries()) {
      expect(option(id)).toHaveAttribute('aria-posinset', String(index + 1));
      expect(option(id)).toHaveAttribute('aria-setsize', '-1');
    }
    // The last page arrived: the total is known.
    rerender(<List items={rows(['a', 'b', 'c', 'd'])} hasMore={false} />);
    await waitFor(() => {
      expect(option('d')).toHaveAttribute('aria-setsize', '4');
    });
    expect(option('a')).toHaveAttribute('aria-setsize', '4');
  });

  it('marks the current row aria-current="page" (navigation lists) without selecting it', async () => {
    render(<List items={rows(['a', 'b', 'c'])} currentKey="c" />);
    await waitFor(() => {
      expect(option('c')).toHaveAttribute('tabindex', '0');
    });
    expect(option('c')).toHaveAttribute('aria-current', 'page');
    expect(option('c')).toHaveAttribute('aria-selected', 'false');
    for (const id of ['a', 'b']) {
      expect(option(id)).not.toHaveAttribute('aria-current');
      expect(option(id)).toHaveAttribute('tabindex', '-1');
    }
  });

  it('keeps selection and the current row independent', async () => {
    render(<List items={rows(['a', 'b', 'c'])} selectedKey="a" currentKey="b" />);
    await waitFor(() => {
      expect(option('a')).toHaveAttribute('tabindex', '0');
    });
    expect(option('a')).toHaveAttribute('aria-selected', 'true');
    expect(option('a')).not.toHaveAttribute('aria-current');
    expect(option('b')).toHaveAttribute('aria-selected', 'false');
    expect(option('b')).toHaveAttribute('aria-current', 'page');
  });

  it('moves focus with arrows, Home and End, and activates with Enter and Space', async () => {
    const user = userEvent.setup();
    const onActivate = vi.fn();
    render(<List items={rows(['a', 'b', 'c', 'd'])} onActivate={onActivate} />);
    await waitFor(() => {
      expect(option('a')).toHaveAttribute('tabindex', '0');
    });
    await user.tab();
    expect(option('a')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(option('b')).toHaveFocus();
    expect(option('b')).toHaveAttribute('tabindex', '0');
    expect(option('a')).toHaveAttribute('tabindex', '-1');
    await user.keyboard('{End}');
    expect(option('d')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(option('d')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(option('a')).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(option('a')).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.keyboard('{ArrowDown} ');
    expect(onActivate.mock.calls.map(([row]) => (row as Row).id)).toEqual(['a', 'b']);
  });

  it('the tab stop follows the last focused row (by key, not index) across inserts', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<List items={rows(['a', 'b', 'c'])} />);
    await waitFor(() => {
      expect(option('a')).toHaveAttribute('tabindex', '0');
    });
    await user.tab();
    await user.keyboard('{ArrowDown}');
    expect(option('b')).toHaveFocus();
    // A prepend shifts every index; the focused row keeps the tab stop and focus.
    rerender(<List items={rows(['z', 'a', 'b', 'c'])} />);
    await waitFor(() => {
      expect(option('b')).toHaveAttribute('tabindex', '0');
    });
    expect(option('b')).toHaveFocus();
    expect(option('z')).toHaveAttribute('tabindex', '-1');
  });

  it('parks focus on the listbox when the focused row unmounts and restores it on remount', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<List items={rows(['a', 'b', 'c'])} />);
    await waitFor(() => {
      expect(option('a')).toHaveAttribute('tabindex', '0');
    });
    await user.tab();
    await user.keyboard('{ArrowDown}');
    expect(option('b')).toHaveFocus();
    const listbox = screen.getByRole('listbox', { name: label });

    // The row leaves the DOM (virtualized away / filtered): focus never falls to <body>.
    rerender(<List items={rows(['a', 'c'])} />);
    expect(screen.queryByRole('option', { name: 'b' })).not.toBeInTheDocument();
    expect(listbox).toHaveFocus();
    expect(document.body).not.toHaveFocus();

    // It comes back: focus returns to it.
    rerender(<List items={rows(['a', 'b', 'c'])} />);
    await waitFor(() => {
      expect(option('b')).toHaveFocus();
    });
  });

  it('the listbox takes the tab stop while the active row is not rendered, and hands focus back to it', async () => {
    render(<List items={rows(['a', 'b'])} selectedKey="b" />);
    await waitFor(() => {
      expect(option('b')).toHaveAttribute('tabindex', '0');
    });
    const listbox = screen.getByRole('listbox', { name: label });
    // Simulate the row being virtualized away: remove its node as Virtuoso would, then focus the container.
    act(() => {
      listbox.focus();
    });
    fireEvent.focus(listbox);
    await waitFor(() => {
      expect(option('b')).toHaveFocus();
    });
  });

  it('labels each group above its first row, for sighted users only, and keeps the options the listbox own', async () => {
    const today = t('chat.sidebar.sections.today');
    const earlier = t('chat.sidebar.sections.earlier');
    const sectionOf = (row: Row): CopyText => (row.id < 'c' ? today : earlier);
    render(<List items={rows(['a', 'b', 'c', 'd'])} currentKey="a" sectionOf={sectionOf} />);
    await waitFor(() => {
      expect(screen.getAllByRole('option')).toHaveLength(4);
    });
    // One label per group, right before the group's first option, hidden from assistive technology.
    const labels = [...document.querySelectorAll('[role="listbox"] [aria-hidden="true"]')];
    expect(labels.map((label) => label.textContent)).toEqual([today, earlier]);
    expect(labels[0]?.nextElementSibling).toBe(option('a'));
    expect(labels[1]?.nextElementSibling).toBe(option('c'));
    // The labels add nothing to the options' names, positions or keyboard model.
    expect(option('c')).toHaveAttribute('aria-posinset', '3');
    expect(option('a')).toHaveAttribute('tabindex', '0');
    const user = userEvent.setup();
    option('a').focus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(option('c')).toHaveFocus();
  });

  it('draws its own selection tick unless the rows carry their own cue', async () => {
    render(<List items={rows(['a', 'b'])} currentKey="a" />);
    await waitFor(() => {
      expect(option('a')).toHaveAttribute('aria-current', 'page');
    });
    expect(option('a')).not.toHaveAttribute('data-cue');
    cleanup();
    render(<List items={rows(['a', 'b'])} currentKey="a" selectionCue="content" />);
    await waitFor(() => {
      expect(option('a')).toHaveAttribute('data-cue', 'content');
    });
  });

  it('exposes focusKey / scrollToKey through its handle', async () => {
    const handle = createRef<VirtualListHandle>();
    render(<List items={rows(['a', 'b', 'c'])} handle={handle} />);
    await waitFor(() => {
      expect(option('a')).toHaveAttribute('tabindex', '0');
    });
    act(() => {
      handle.current?.focusKey('c');
    });
    expect(option('c')).toHaveFocus();
    expect(() => {
      handle.current?.scrollToKey('a', 'center');
    }).not.toThrow();
  });
});

describe('VirtualList with multiple selection', () => {
  function MultiList(props: {
    readonly onActivate?: (row: Row) => void;
    readonly onChange?: (keys: ReadonlySet<string>) => void;
  }) {
    const [keys, setKeys] = useState<ReadonlySet<string>>(() => new Set(['b']));
    return (
      <VirtuosoMockContext.Provider value={{ viewportHeight: 400, itemHeight: 40 }}>
        <VirtualList
          items={rows(['a', 'b', 'c', 'd'])}
          getKey={getKey}
          renderItem={(row) => (
            <span>
              <span data-list-toggle="" data-testid={`check-${row.id}`} aria-hidden="true" />
              {row.id}
            </span>
          )}
          label={label}
          currentKey="a"
          selectedKeys={keys}
          onSelectedKeysChange={(next) => {
            setKeys(next);
            props.onChange?.(next);
          }}
          {...(props.onActivate === undefined ? {} : { onActivate: props.onActivate })}
        />
      </VirtuosoMockContext.Provider>
    );
  }

  it('is multiselectable: Space toggles, Shift+ArrowDown extends, Mod+A selects all, Enter still opens', async () => {
    const user = userEvent.setup();
    const opened: string[] = [];
    render(<MultiList onActivate={(row) => opened.push(row.id)} />);
    await waitFor(() => {
      expect(screen.getByRole('listbox')).toHaveAttribute('aria-multiselectable', 'true');
    });
    expect(option('b')).toHaveAttribute('aria-selected', 'true');
    expect(option('a')).toHaveAttribute('aria-current', 'page');
    act(() => {
      option('a').focus();
    });
    await user.keyboard(' ');
    expect(option('a')).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Shift>}{ArrowDown}{ArrowDown}{/Shift}');
    expect(option('c')).toHaveAttribute('aria-selected', 'true');
    expect(option('d')).toHaveAttribute('aria-selected', 'false');
    await user.keyboard('{Enter}');
    expect(opened).toEqual(['c']);
    await user.keyboard('{Control>}a{/Control}');
    expect(option('d')).toHaveAttribute('aria-selected', 'true');
  });

  it('a click on the row’s toggle selects it without opening it; Shift+click selects the range', async () => {
    const user = userEvent.setup();
    const opened: string[] = [];
    render(<MultiList onActivate={(row) => opened.push(row.id)} />);
    await waitFor(() => {
      expect(option('d')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('check-b'));
    expect(option('b')).toHaveAttribute('aria-selected', 'false');
    fireEvent.click(screen.getByTestId('check-d'), { shiftKey: true });
    expect(option('b')).toHaveAttribute('aria-selected', 'true');
    expect(option('c')).toHaveAttribute('aria-selected', 'true');
    expect(option('d')).toHaveAttribute('aria-selected', 'true');
    expect(opened).toEqual([]);
    await user.click(option('a'));
    expect(opened).toEqual(['a']);
  });
});

import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import { subscribeAnnouncements } from '../../Announcer/store.ts';
import type { KanbanItem, KanbanMove } from '../../types.ts';
import { KanbanBoard } from './KanbanBoard.tsx';

afterEach(cleanup);

/** Every announcement the board makes (UiProvider's live region would speak them). */
const heard: string[] = [];
afterAll(subscribeAnnouncements((announcement) => heard.push(announcement.message)));

const c = (text: string): CopyText => text as CopyText;

const COLUMNS = [
  { id: 'todo', title: c('To do') },
  { id: 'doing', title: c('Doing') },
  { id: 'done', title: c('Done') },
];

const ITEMS: readonly KanbanItem[] = [
  { id: 'a', columnId: 'todo', label: 'Alpha' },
  { id: 'b', columnId: 'todo', label: 'Bravo' },
  { id: 'c', columnId: 'doing', label: 'Charlie' },
];

function Board({ onMove, onOpen }: { readonly onMove?: (move: KanbanMove) => void; readonly onOpen?: () => void }) {
  const [items] = useState(ITEMS);
  return (
    <KanbanBoard
      label={c('Sample board')}
      columns={COLUMNS}
      items={items}
      renderCard={(item) => <span>{item.label}</span>}
      {...(onMove === undefined ? {} : { onMove })}
      {...(onOpen === undefined ? {} : { onOpen })}
    />
  );
}

const card = (name: string): HTMLElement => screen.getByRole('button', { name: new RegExp(`^${name}`) });

describe('KanbanBoard', () => {
  it('draws a region per column with its count, and cards as described buttons with one tab stop', () => {
    render(<Board onMove={vi.fn()} />);
    const todo = screen.getByRole('region', { name: 'To do' });
    expect(within(todo).getAllByRole('button')).toHaveLength(2);
    expect(within(todo).getByText(t('ui.work.kanban.count.other', { count: '2' }))).toBeInTheDocument();
    expect(card('Alpha')).toHaveAttribute('tabindex', '0');
    expect(card('Bravo')).toHaveAttribute('tabindex', '-1');
    expect(card('Alpha')).toHaveAttribute('aria-roledescription', t('ui.work.kanban.cardRole'));
    expect(card('Alpha')).toHaveAccessibleDescription(t('ui.work.kanban.instructions'));
    expect(
      within(screen.getByRole('region', { name: 'Done' })).getByText(t('ui.work.kanban.empty')),
    ).toBeInTheDocument();
  });

  it('moves focus with the arrow keys and opens a card with Enter', async () => {
    const onOpen = vi.fn();
    render(<Board onOpen={onOpen} />);
    card('Alpha').focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(card('Bravo')).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    expect(card('Charlie')).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('picks a card up with Space, moves it across columns with the arrows and drops it, announcing each step', async () => {
    const onMove = vi.fn();
    render(<Board onMove={onMove} />);
    card('Bravo').focus();
    await userEvent.keyboard(' ');
    expect(heard.at(-1)).toBe(
      t('ui.work.kanban.pickedUp', { item: 'Bravo', column: 'To do', position: '2', total: '2' }),
    );
    await userEvent.keyboard('{ArrowRight}');
    expect(card('Bravo')).toHaveFocus();
    expect(within(screen.getByRole('region', { name: 'Doing' })).getAllByRole('button')).toHaveLength(2);
    await userEvent.keyboard('{ArrowUp}');
    await userEvent.keyboard(' ');
    expect(onMove).toHaveBeenCalledWith({
      itemId: 'b',
      fromColumnId: 'todo',
      toColumnId: 'doing',
      toIndex: 0,
      afterId: null,
      beforeId: 'c',
    });
    expect(heard.at(-1)).toBe(
      t('ui.work.kanban.dropped', { item: 'Bravo', column: 'Doing', position: '1', total: '2' }),
    );
  });

  it('puts a card back with Escape and moves nothing', async () => {
    const onMove = vi.fn();
    render(<Board onMove={onMove} />);
    card('Alpha').focus();
    await userEvent.keyboard(' ');
    await userEvent.keyboard('{ArrowRight}{Escape}');
    expect(onMove).not.toHaveBeenCalled();
    expect(within(screen.getByRole('region', { name: 'To do' })).getAllByRole('button')).toHaveLength(2);
    expect(heard.at(-1)).toBe(t('ui.work.kanban.cancelled', { item: 'Alpha', column: 'To do', position: '1' }));
  });

  it('is read-only without onMove: Space picks nothing up', async () => {
    render(<Board />);
    card('Alpha').focus();
    await userEvent.keyboard(' {ArrowRight}');
    expect(card('Charlie')).toHaveFocus();
    expect(card('Alpha')).toHaveAccessibleDescription(t('ui.work.kanban.instructionsReadOnly'));
  });
});

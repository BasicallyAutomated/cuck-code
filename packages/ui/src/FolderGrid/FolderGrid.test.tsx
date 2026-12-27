/**
 * FolderGrid: the grid's list (targets first), a mouse drag onto a target (onMove, the ending click swallowed), a press
 * too short to drag, touch, a menu button and Escape never moving anything, and no drag at all without `onMove`.
 * jsdom has no hit testing or pointer capture: `elementsFromPoint` answers the element the test names.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { CopyText } from '../strings/copy-text.ts';
import type { FolderGridMove } from '../types.ts';
import { Button } from '../Button/Button.tsx';
import { IconButton } from '../IconButton/IconButton.tsx';
import { FolderGrid } from './FolderGrid.tsx';

const copy = (text: string) => text as CopyText;
const TARGETS = [
  { id: 'f-design', label: copy('Design') },
  { id: 'f-archive', label: copy('Archive') },
];
const ITEMS = [
  { id: 'p-site', label: copy('Website') },
  { id: 'p-app', label: copy('Mobile app') },
];

let hit: Element | null = null;

beforeEach(() => {
  hit = null;
  Object.defineProperty(document, 'elementsFromPoint', {
    configurable: true,
    value: () => (hit === null ? [] : [hit]),
  });
  Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', { configurable: true, value: vi.fn() });
});
afterEach(cleanup);

function renderGrid(onMove?: (move: FolderGridMove) => void, onOpen = vi.fn()) {
  render(
    <FolderGrid
      label={t('gallery.lists.folderGrid.label')}
      targets={TARGETS}
      items={ITEMS}
      renderTarget={(target) => <span>{target.label}</span>}
      renderItem={(item) => (
        <div>
          <Button
            onClick={() => {
              onOpen(item.id);
            }}
          >
            {item.label}
          </Button>
          <IconButton icon="more" label={copy(`More ${item.label}`)} aria-haspopup="menu" />
        </div>
      )}
      {...(onMove === undefined ? {} : { onMove })}
    />,
  );
  return { onOpen };
}

const cellOf = (name: string): HTMLElement => {
  const cell = screen.getByText(name).closest('li');
  if (cell === null) throw new Error(`no cell for ${name}`);
  return cell;
};

/** A mouse press on `from`, moved by `distance` pixels, then released over `over` (null: over nothing). */
function drag(from: HTMLElement, over: Element | null, distance = 40, pointerType = 'mouse'): void {
  fireEvent.pointerDown(from, { button: 0, pointerId: 1, pointerType, clientX: 10, clientY: 10 });
  hit = over;
  fireEvent.pointerMove(from, { pointerId: 1, pointerType, clientX: 10 + distance, clientY: 10 });
  fireEvent.pointerUp(from, { pointerId: 1, pointerType, clientX: 10 + distance, clientY: 10 });
}

describe('FolderGrid', () => {
  it('draws one named list: the targets first, then the cards', () => {
    renderGrid(vi.fn());
    const list = screen.getByRole('list', { name: t('gallery.lists.folderGrid.label') });
    const cells = within(list).getAllByRole('listitem');
    expect(cells.map((cell) => cell.textContent)).toEqual([
      'Design',
      'Archive',
      expect.any(String),
      expect.any(String),
    ]);
    expect(within(cells[2] as HTMLElement).getByRole('button', { name: 'Website' })).toBeTruthy();
    expect(within(cells[3] as HTMLElement).getByRole('button', { name: 'More Mobile app' })).toBeTruthy();
  });

  it('moves a card dropped on a target, and swallows the click that ends the drag', () => {
    const onMove = vi.fn();
    const { onOpen } = renderGrid(onMove);
    const button = screen.getByRole('button', { name: 'Website' });
    drag(button, cellOf('Archive'));
    expect(onMove).toHaveBeenCalledWith({ itemId: 'p-site', targetId: 'f-archive' });
    fireEvent.click(button);
    expect(onOpen).not.toHaveBeenCalled();
    // The next plain click opens it.
    fireEvent.pointerDown(button, { button: 0, pointerId: 2, pointerType: 'mouse', clientX: 0, clientY: 0 });
    fireEvent.pointerUp(button, { pointerId: 2, pointerType: 'mouse', clientX: 0, clientY: 0 });
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledWith('p-site');
  });

  it('shows the held card’s name while it is dragged, and lights the target under it', () => {
    renderGrid(vi.fn());
    const button = screen.getByRole('button', { name: 'Mobile app' });
    fireEvent.pointerDown(button, { button: 0, pointerId: 1, pointerType: 'mouse', clientX: 10, clientY: 10 });
    hit = cellOf('Design');
    fireEvent.pointerMove(button, { pointerId: 1, pointerType: 'mouse', clientX: 60, clientY: 10 });
    const chip = document.querySelector('[data-ui="folder-grid-chip"]');
    expect(chip?.textContent).toBe('Mobile app');
    expect(cellOf('Design').className).toMatch(/over/);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(document.querySelector('[data-ui="folder-grid-chip"]')).toBeNull();
    expect(cellOf('Design').className).not.toMatch(/over/);
  });

  it('moves nothing for a short press, a drop off every target, Escape, touch or a press on a menu button', () => {
    const onMove = vi.fn();
    renderGrid(onMove);
    const button = screen.getByRole('button', { name: 'Website' });
    drag(button, cellOf('Design'), 3);
    drag(button, null);
    drag(button, cellOf('Design'), 40, 'touch');
    drag(screen.getByRole('button', { name: 'More Website' }), cellOf('Design'));
    fireEvent.pointerDown(button, { button: 0, pointerId: 9, pointerType: 'mouse', clientX: 10, clientY: 10 });
    hit = cellOf('Design');
    fireEvent.pointerMove(button, { pointerId: 9, pointerType: 'mouse', clientX: 60, clientY: 10 });
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.pointerUp(button, { pointerId: 9, pointerType: 'mouse', clientX: 60, clientY: 10 });
    expect(onMove).not.toHaveBeenCalled();
  });

  it('drags nothing without onMove', () => {
    const { onOpen } = renderGrid();
    const button = screen.getByRole('button', { name: 'Website' });
    drag(button, cellOf('Design'));
    expect(document.querySelector('[data-ui="folder-grid-chip"]')).toBeNull();
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledWith('p-site');
  });
});

/**
 * EmojiGrid — the EmojiPicker's grid of emoji (APG grid pattern, one tab stop): rows of cells, each a button named
 * by the emoji's name. Arrow keys move by cell and row (mirrored in right-to-left text), Home/End to the row's ends,
 * Ctrl+Home/End to the first and last emoji; ArrowUp on the first row returns to the search field. Enter or Space
 * picks (they are buttons).
 *
 * The column count follows the width the grid has (a ResizeObserver against a probe one cell wide), so the rows
 * re-flow with the layout and at 200% text instead of overflowing. The rows are real `role="row"` elements, so the
 * keyboard's idea of "the row above" always matches what is drawn.
 */
import {
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
  type RefObject,
} from 'react';
import type { EmojiEntry } from './emoji-catalog.ts';
import type { CopyText } from '@cuckcode/ui/internal/strings/copy-text.ts';
import {
  CompositeGridBase,
  CompositeGridCellBase,
  CompositeGridRowBase,
} from '@cuckcode/ui/internal/primitives/GridBase.tsx';
import { Pressable } from '@cuckcode/ui/internal/primitives/Pressable.tsx';
import styles from './EmojiPicker.module.css';

export interface EmojiGridHandle {
  /** Moves focus to the grid's active cell. */
  focus(): void;
}

interface EmojiGridProps {
  readonly entries: readonly EmojiEntry[];
  readonly label: CopyText;
  readonly onSelect: (emoji: string) => void;
  readonly onActiveChange: (entry: EmojiEntry) => void;
  /** ArrowUp on the first row: back to whatever is above the grid. */
  readonly onExitStart: () => void;
  readonly ref?: Ref<EmojiGridHandle>;
}

/** Columns until the first measurement (and where there is no layout, as in jsdom). */
const DEFAULT_COLUMNS = 8;

function useColumns(container: RefObject<HTMLElement | null>, probe: RefObject<HTMLElement | null>): number {
  const [columns, setColumns] = useState(DEFAULT_COLUMNS);
  useLayoutEffect(() => {
    const element = container.current;
    const cell = probe.current;
    if (element === null || cell === null) return undefined;
    const measure = () => {
      const cellWidth = cell.getBoundingClientRect().width;
      const width = element.clientWidth;
      if (cellWidth > 0 && width > 0) setColumns(Math.max(1, Math.floor(width / cellWidth)));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(cell);
    return () => {
      observer.disconnect();
    };
  }, [container, probe]);
  return columns;
}

export function EmojiGrid({ entries, label, onSelect, onActiveChange, onExitStart, ref }: EmojiGridProps) {
  const [active, setActive] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const probeRef = useRef<HTMLSpanElement>(null);
  const cells = useRef<(HTMLButtonElement | null)[]>([]);
  const columns = useColumns(containerRef, probeRef);
  const last = entries.length - 1;
  const current = Math.min(active, last);

  const focusCell = useCallback((index: number) => {
    cells.current[index]?.focus();
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => {
        focusCell(current);
      },
    }),
    [focusCell, current],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
    const backward = rtl ? 'ArrowRight' : 'ArrowLeft';
    const rowStart = current - (current % columns);
    let next: number;
    switch (event.key) {
      case forward:
        next = Math.min(current + 1, last);
        break;
      case backward:
        next = Math.max(current - 1, 0);
        break;
      case 'ArrowDown':
        next = current + columns <= last ? current + columns : current;
        break;
      case 'ArrowUp':
        if (current - columns < 0) {
          event.preventDefault();
          onExitStart();
          return;
        }
        next = current - columns;
        break;
      case 'Home':
        next = event.ctrlKey ? 0 : rowStart;
        break;
      case 'End':
        next = event.ctrlKey ? last : Math.min(rowStart + columns - 1, last);
        break;
      default:
        return;
    }
    event.preventDefault();
    setActive(next);
    focusCell(next);
  };

  const rows: (readonly EmojiEntry[])[] = [];
  for (let start = 0; start < entries.length; start += columns) rows.push(entries.slice(start, start + columns));

  return (
    <div ref={containerRef} className={styles['grid-frame']}>
      <span ref={probeRef} className={styles['probe']} aria-hidden="true" />
      <CompositeGridBase label={label} className={styles['grid']} onKeyDown={onKeyDown}>
        {rows.map((row, rowIndex) => (
          // Rows are positions in a list that only re-chunks as a whole: the index is their identity.
          <CompositeGridRowBase key={rowIndex} className={styles['row']}>
            {row.map((entry, column) => {
              const index = rowIndex * columns + column;
              return (
                <CompositeGridCellBase key={entry.emoji} className={styles['cell']}>
                  <Pressable
                    ref={(element) => {
                      cells.current[index] = element;
                    }}
                    appearance="ghost"
                    inset
                    tabIndex={index === current ? 0 : -1}
                    aria-label={entry.name}
                    className={styles['emoji']}
                    onClick={() => {
                      onSelect(entry.emoji);
                    }}
                    onFocus={() => {
                      setActive(index);
                      onActiveChange(entry);
                    }}
                    onMouseEnter={() => {
                      onActiveChange(entry);
                    }}
                  >
                    {entry.emoji}
                  </Pressable>
                </CompositeGridCellBase>
              );
            })}
          </CompositeGridRowBase>
        ))}
      </CompositeGridBase>
    </div>
  );
}

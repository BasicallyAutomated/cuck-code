/**
 * KanbanBoard — items in columns, moved by pointer or keyboard (KanbanBoardProps in ../../types.ts).
 *
 * Keyboard (WAI-ARIA APG drag-and-drop guidance; one tab stop for the board, roving between cards):
 *  - not holding a card: arrows move focus (Up/Down in a column, Left/Right to the nearest card of the next column
 *    that has one), Home/End to a column's ends, Enter opens, Space picks the focused card up;
 *  - holding a card: Up/Down move it within its column, Left/Right into the next column (same position, clamped),
 *    Space or Enter drops it, Escape (or leaving the card) puts it back. Each step is announced.
 * Pointer: a mouse or pen press that travels a few pixels picks the card up; the board reflows under the pointer;
 * releasing drops, a cancelled pointer puts it back; the click that ends a drag does not open the card. Once a card is
 * lifted the board follows the pointer on its window, not on the card: reordering moves the card's element, which
 * releases its pointer capture, so the card's own handlers would stop hearing the drag after the first slot. Touch
 * scrolls as usual: on touch, the card's context menu (long press) offers "Move to <column>", as Shift+F10 does.
 */
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { useEffectEvent } from '../../lib/use-effect-event.ts';
import { t } from '../../adapters/strings.ts';
import type { CopyText } from '../../strings/copy-text.ts';
import type { KanbanBoardProps, KanbanColumnSpec, KanbanItem, MenuItemSpec } from '../../types.ts';
import { useAnnounce } from '../../Announcer/useAnnounce.ts';
import { ContextMenu } from '../../ContextMenu/ContextMenu.tsx';
import { cx } from '../../lib/cx.ts';
import { formatCount, pluralForm } from '../../lib/count.ts';
import { DraggableBase } from '../../primitives/DraggableBase.tsx';
import { VisuallyHidden } from '../../VisuallyHidden/VisuallyHidden.tsx';
import { SectionHeader } from '../SectionHeader/SectionHeader.tsx';
import styles from './KanbanBoard.module.css';

/** Pixels a pointer must travel with the button down before a press becomes a drag. */
const DRAG_THRESHOLD = 6;

/** The card being held: where it is now (column, index among the others there) and where it started. */
interface Grab {
  readonly itemId: string;
  readonly columnId: string;
  readonly index: number;
  readonly fromColumnId: string;
  readonly fromIndex: number;
  readonly mode: 'keyboard' | 'pointer';
}

type Layout<T> = ReadonlyMap<string, readonly T[]>;

function group<T extends KanbanItem>(columns: readonly KanbanColumnSpec[], items: readonly T[]): Layout<T> {
  const layout = new Map<string, T[]>(columns.map((column) => [column.id, []]));
  for (const item of items) layout.get(item.columnId)?.push(item);
  return layout;
}

/** The layout with the held card taken out of its column and put at the grab's place. */
function withGrab<T extends KanbanItem>(layout: Layout<T>, grab: Grab, item: T | undefined): Layout<T> {
  if (item === undefined) return layout;
  const next = new Map<string, T[]>();
  for (const [columnId, list] of layout)
    next.set(
      columnId,
      list.filter((each) => each.id !== grab.itemId),
    );
  const target = next.get(grab.columnId);
  target?.splice(Math.min(grab.index, target.length), 0, item);
  return next;
}

function locate<T extends KanbanItem>(layout: Layout<T>, id: string): { columnId: string; index: number } | null {
  for (const [columnId, list] of layout) {
    const index = list.findIndex((each) => each.id === id);
    if (index >= 0) return { columnId, index };
  }
  return null;
}

export function KanbanBoard<T extends KanbanItem>({
  label,
  columns,
  items,
  renderCard,
  onMove,
  onOpen,
}: KanbanBoardProps<T>) {
  const announce = useAnnounce();
  const instructionsId = useId();
  const headingId = useId();
  const [focusId, setFocusId] = useState<string | null>(null);
  const [grab, setGrab] = useState<Grab | null>(null);
  const cards = useRef(new Map<string, HTMLElement>());
  /** A card to focus after the next render (a held card moved into another column remounts there). */
  const pendingFocus = useRef<string | null>(null);
  const press = useRef<{
    readonly id: string;
    readonly x: number;
    readonly y: number;
    readonly pointerId: number;
  } | null>(null);
  const suppressClick = useRef(false);

  const byId = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const base = useMemo(() => group(columns, items), [columns, items]);
  const layout = useMemo(
    () => (grab === null ? base : withGrab(base, grab, byId.get(grab.itemId))),
    [base, grab, byId],
  );
  const columnIds = columns.map((column) => column.id);
  const titleOf = (columnId: string): CopyText =>
    columns.find((column) => column.id === columnId)?.title ?? (columnId as CopyText);
  const tabStop = focusId !== null && byId.has(focusId) ? focusId : (items[0]?.id ?? null);

  useLayoutEffect(() => {
    const id = pendingFocus.current;
    if (id === null) return;
    pendingFocus.current = null;
    cards.current.get(id)?.focus();
  });

  const focusCard = (id: string): void => {
    setFocusId(id);
    pendingFocus.current = id;
  };

  const sizeOf = (columnId: string): number => layout.get(columnId)?.length ?? 0;

  const pickUp = (item: T, mode: Grab['mode']): void => {
    const at = locate(base, item.id);
    if (at === null || onMove === undefined) return;
    setGrab({
      itemId: item.id,
      columnId: at.columnId,
      index: at.index,
      fromColumnId: at.columnId,
      fromIndex: at.index,
      mode,
    });
    if (mode === 'keyboard') {
      announce(
        t('ui.work.kanban.pickedUp', {
          item: item.label,
          column: titleOf(at.columnId),
          position: formatCount(at.index + 1),
          total: formatCount(sizeOf(at.columnId)),
        }),
      );
    }
  };

  const moveGrab = (columnId: string, index: number): void => {
    if (grab === null) return;
    const others = (base.get(columnId)?.length ?? 0) - (grab.fromColumnId === columnId ? 1 : 0);
    const clamped = Math.max(0, Math.min(index, others));
    if (columnId === grab.columnId && clamped === grab.index) return;
    setGrab({ ...grab, columnId, index: clamped });
    if (grab.mode === 'keyboard') {
      pendingFocus.current = grab.itemId;
      announce(
        t('ui.work.kanban.moved', {
          column: titleOf(columnId),
          position: formatCount(clamped + 1),
          total: formatCount(others + 1),
        }),
      );
    }
  };

  const drop = (): void => {
    if (grab === null) return;
    const item = byId.get(grab.itemId);
    const list = layout.get(grab.columnId) ?? [];
    const index = list.findIndex((each) => each.id === grab.itemId);
    setGrab(null);
    if (item === undefined || index < 0) return;
    announce(
      t('ui.work.kanban.dropped', {
        item: item.label,
        column: titleOf(grab.columnId),
        position: formatCount(index + 1),
        total: formatCount(list.length),
      }),
    );
    if (grab.columnId === grab.fromColumnId && index === grab.fromIndex) return;
    onMove?.({
      itemId: item.id,
      fromColumnId: grab.fromColumnId,
      toColumnId: grab.columnId,
      toIndex: index,
      afterId: list[index - 1]?.id ?? null,
      beforeId: list[index + 1]?.id ?? null,
    });
  };

  const cancel = (): void => {
    if (grab === null) return;
    const item = byId.get(grab.itemId);
    setGrab(null);
    pendingFocus.current = grab.itemId;
    if (item !== undefined) {
      announce(
        t('ui.work.kanban.cancelled', {
          item: item.label,
          column: titleOf(grab.fromColumnId),
          position: formatCount(grab.fromIndex + 1),
        }),
      );
    }
  };

  /** Moves to another column, or focus to the nearest card of the next column that has one. */
  const nextColumn = (from: string, step: 1 | -1, holding: boolean): string | null => {
    for (let index = columnIds.indexOf(from) + step; index >= 0 && index < columnIds.length; index += step) {
      const id = columnIds[index];
      if (id === undefined) break;
      if (holding || (layout.get(id)?.length ?? 0) > 0) return id;
    }
    return null;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, item: T): void => {
    const at = locate(layout, item.id);
    if (at === null) return;
    const list = layout.get(at.columnId) ?? [];
    const holding = grab?.itemId === item.id;
    const key = event.key;
    let handled = true;
    if (holding) {
      if (key === 'ArrowUp') moveGrab(at.columnId, at.index - 1);
      else if (key === 'ArrowDown') moveGrab(at.columnId, at.index + 1);
      else if (key === 'ArrowLeft' || key === 'ArrowRight') {
        const step = (key === 'ArrowRight') !== (getComputedStyle(event.currentTarget).direction === 'rtl') ? 1 : -1;
        const target = nextColumn(at.columnId, step, true);
        if (target !== null) moveGrab(target, at.index);
      } else if (key === ' ' || key === 'Enter') drop();
      else if (key === 'Escape') cancel();
      else handled = false;
    } else if (key === 'ArrowUp' || key === 'ArrowDown') {
      const target = list[at.index + (key === 'ArrowUp' ? -1 : 1)];
      if (target !== undefined) focusCard(target.id);
    } else if (key === 'Home' || key === 'End') {
      const target = key === 'Home' ? list[0] : list.at(-1);
      if (target !== undefined) focusCard(target.id);
    } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const step = (key === 'ArrowRight') !== (getComputedStyle(event.currentTarget).direction === 'rtl') ? 1 : -1;
      const target = nextColumn(at.columnId, step, false);
      const targetList = target === null ? [] : (layout.get(target) ?? []);
      const card = targetList[Math.min(at.index, targetList.length - 1)];
      if (card !== undefined) focusCard(card.id);
    } else if (key === 'Enter') onOpen?.(item);
    else if (key === ' ' && onMove !== undefined) pickUp(item, 'keyboard');
    else handled = false;
    if (handled) event.preventDefault();
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>, item: T): void => {
    if (onMove === undefined || event.button !== 0 || event.pointerType === 'touch') return;
    press.current = { id: item.id, x: event.clientX, y: event.clientY, pointerId: event.pointerId };
    // A drag that ended off its card fired no click to swallow: a new press must not lose its own.
    suppressClick.current = false;
  };

  const pointerTarget = (x: number, y: number): { columnId: string; index: number } | null => {
    const doc = cards.current.values().next().value?.ownerDocument;
    const column = doc
      ?.elementsFromPoint(x, y)
      .map((element) => element.closest<HTMLElement>('[data-kanban-column]'))
      .find((element) => element !== null);
    const columnId = column?.dataset['kanbanColumn'];
    if (columnId === undefined || grab === null) return null;
    const others = (layout.get(columnId) ?? []).filter((each) => each.id !== grab.itemId);
    let index = others.length;
    for (const [position, each] of others.entries()) {
      const rect = cards.current.get(each.id)?.getBoundingClientRect();
      if (rect !== undefined && y < rect.top + rect.height / 2) {
        index = position;
        break;
      }
    }
    return { columnId, index };
  };

  /** Before a card is lifted: a press that travels far enough picks it up (the window follows it from then on). */
  const onPointerMove = (event: PointerEvent<HTMLDivElement>, item: T): void => {
    const start = press.current;
    if (start?.id !== item.id || grab !== null) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < DRAG_THRESHOLD) return;
    event.currentTarget.setPointerCapture(start.pointerId);
    pickUp(item, 'pointer');
  };

  /** A press that never became a drag ends on the card; a drag ends on the window (below). */
  const onPointerUp = (): void => {
    if (grab?.mode !== 'pointer') press.current = null;
  };

  const onPointerCancel = (): void => {
    if (grab?.mode !== 'pointer') press.current = null;
  };

  const pointerDragging = grab?.mode === 'pointer';
  const followPointer = useEffectEvent((event: globalThis.PointerEvent): void => {
    if (press.current?.pointerId !== event.pointerId) return;
    if (event.type === 'pointermove') {
      const target = pointerTarget(event.clientX, event.clientY);
      if (target !== null) moveGrab(target.columnId, target.index);
      return;
    }
    press.current = null;
    if (event.type === 'pointerup') {
      suppressClick.current = true;
      drop();
    } else cancel();
  });
  useEffect(() => {
    if (!pointerDragging) return;
    const view = cards.current.values().next().value?.ownerDocument.defaultView ?? null;
    if (view === null) return;
    const listener = (event: globalThis.PointerEvent): void => {
      followPointer(event);
    };
    const kinds = ['pointermove', 'pointerup', 'pointercancel'] as const;
    for (const kind of kinds) view.addEventListener(kind, listener);
    return () => {
      for (const kind of kinds) view.removeEventListener(kind, listener);
    };
  }, [pointerDragging]);

  const moveMenu = (item: T, columnId: string): MenuItemSpec[] =>
    columns
      .filter((column) => column.id !== columnId)
      .map((column) => ({
        id: `move-${column.id}`,
        label: t('ui.work.kanban.moveTo', { column: column.title }),
        onSelect: () => {
          const target = base.get(column.id) ?? [];
          announce(
            t('ui.work.kanban.dropped', {
              item: item.label,
              column: column.title,
              position: formatCount(target.length + 1),
              total: formatCount(target.length + 1),
            }),
          );
          onMove?.({
            itemId: item.id,
            fromColumnId: columnId,
            toColumnId: column.id,
            toIndex: target.length,
            afterId: target.at(-1)?.id ?? null,
            beforeId: null,
          });
        },
      }));

  return (
    <div className={styles['kanban-board']} data-ui="kanban-board">
      <VisuallyHidden id={headingId}>{label}</VisuallyHidden>
      <VisuallyHidden id={instructionsId}>
        {onMove === undefined ? t('ui.work.kanban.instructionsReadOnly') : t('ui.work.kanban.instructions')}
      </VisuallyHidden>
      <div className={styles['columns']} role="group" aria-labelledby={headingId}>
        {columns.map((column) => {
          const list = layout.get(column.id) ?? [];
          const columnHeading = `${headingId}-${column.id}`;
          return (
            <section
              key={column.id}
              className={cx(styles['column'], grab?.columnId === column.id && styles['target'])}
              aria-labelledby={columnHeading}
              data-kanban-column={column.id}
            >
              <div className={styles['column-header']}>
                <SectionHeader
                  id={columnHeading}
                  title={column.title}
                  level={3}
                  count={list.length}
                  countLabel={t(`ui.work.kanban.count.${pluralForm(list.length)}`, { count: formatCount(list.length) })}
                  {...(column.actions === undefined ? {} : { actions: column.actions })}
                />
              </div>
              <ul className={styles['list']}>
                {list.length === 0 ? (
                  <li className={styles['empty']}>{column.emptyLabel ?? t('ui.work.kanban.empty')}</li>
                ) : null}
                {list.map((item) => {
                  const held = grab?.itemId === item.id;
                  const card = (
                    <DraggableBase
                      ref={(element) => {
                        if (element === null) cards.current.delete(item.id);
                        else cards.current.set(item.id, element);
                      }}
                      tabIndex={item.id === tabStop ? 0 : -1}
                      roleDescription={t('ui.work.kanban.cardRole')}
                      describedBy={instructionsId}
                      className={cx(styles['card'], held && styles['held'])}
                      itemId={item.id}
                      data-ui="kanban-card"
                      onFocus={() => {
                        setFocusId(item.id);
                      }}
                      onBlur={() => {
                        // Leaving a held card (Tab, a click elsewhere) puts it back, unless it is only remounting.
                        if (held && grab.mode === 'keyboard' && pendingFocus.current !== item.id) cancel();
                      }}
                      onKeyDown={(event) => {
                        onKeyDown(event, item);
                      }}
                      onPointerDown={(event) => {
                        onPointerDown(event, item);
                      }}
                      onPointerMove={(event) => {
                        onPointerMove(event, item);
                      }}
                      onPointerUp={onPointerUp}
                      onPointerCancel={onPointerCancel}
                      onClick={() => {
                        if (suppressClick.current) {
                          suppressClick.current = false;
                          return;
                        }
                        onOpen?.(item);
                      }}
                    >
                      {renderCard(item)}
                    </DraggableBase>
                  );
                  return (
                    <li key={item.id} className={styles['item']}>
                      {onMove === undefined ? (
                        card
                      ) : (
                        <ContextMenu
                          label={t('ui.work.kanban.moveMenu', { item: item.label })}
                          items={moveMenu(item, column.id)}
                        >
                          {card}
                        </ContextMenu>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

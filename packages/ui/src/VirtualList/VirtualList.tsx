/**
 * VirtualList — a long, single-select list (conversation sidebar, library items) virtualized with
 * react-virtuoso and keyboard-operable as an APG listbox with ONE tab stop:
 *
 *  - Selection and "current" are separate: `selectedKey` marks the chosen option (`aria-selected`), and
 *    navigation lists (the conversation sidebar) mark the row whose view is on screen with `currentKey`
 *    (`aria-current="page"`, the same look) instead.
 *  - Roving focus by KEY (not index), so prepends/inserts never move the user's place. The tab stop is the
 *    last-focused row, else the selected row, else the current row, else the first row.
 *  - When that row is virtualized away (mouse/touch scroll), the listbox container takes the tab stop, so
 *    Tab still reaches the list; focusing the container scrolls to the row and focuses it.
 *  - If the FOCUSED row unmounts, focus moves to the container (never to <body>) and is restored to the row
 *    when it mounts again — before React removes the node, so no focus event is lost.
 *  - ArrowUp/Down, Home/End, PageUp/PageDown move (scrolling the target into view, focusing it once it is
 *    mounted); Enter/Space activate; clicks activate.
 *  - Every option states its position: `aria-posinset` and `aria-setsize`. The set size is the loaded count
 *    only once the list is complete; while `hasMore` (pages left to load) it is -1, ARIA's "unknown total",
 *    so a screen reader never says "1 of 30" for a list that keeps going.
 *
 *  - Multiple selection (`selectedKeys` + `onSelectedKeysChange`): an `aria-multiselectable` listbox. Space toggles
 *    the focused row, Shift+arrows extend from the last toggled row, Mod+A selects every loaded row; a click on a
 *    `data-list-toggle` element in a row (SelectionCheck, drawn for pointers) toggles it, Shift+click a range.
 *
 * Rows are listbox options: `renderItem` must not render interactive elements (per-row actions belong in a
 * context menu or outside the list). The list fills its container's block size; header/footer render
 * inside the scroller, outside the listbox.
 *
 * Groups (`sectionOf`): a row that starts a group carries the group's label above its option, inside the same
 * measured item (a wrapper with no role, so the option is still the listbox's own). The label is hidden from
 * assistive technology — a listbox owns options, not headings — so rows say what groups them in their content.
 * Lists with groups always wrap their options, so a row gaining or losing its label never remounts the option.
 */
import {
  memo,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import {
  Virtuoso,
  type Components,
  type ItemProps,
  type ListProps,
  type ScrollerProps,
  type VirtuosoHandle,
} from 'react-virtuoso';
import type { CopyText } from '../strings/copy-text.ts';
import type { LinkIntent, VirtualListProps } from '../types.ts';
import { useIntentHandlers } from '../Link/link-intent.ts';
import { revealClippedRow } from '../lib/reveal-clipped-row.ts';
import { cx } from '../lib/cx.ts';
import { ListboxBase, ListboxOptionBase } from '../primitives/ListboxBase.tsx';
import { ScrollAreaViewport } from '../ScrollArea/ScrollAreaViewport.tsx';
import styles from './VirtualList.module.css';

interface ListContext {
  readonly label: CopyText;
  readonly count: number;
  /** `aria-setsize` for every option: the loaded count, or -1 (unknown) while more pages exist. */
  readonly setSize: number;
  readonly activeKey: string | null;
  readonly containerHasStop: boolean;
  readonly selectedKey: string | null;
  /** Multiple selection: the selected keys (null in single-select lists). */
  readonly selectedKeys: ReadonlySet<string> | null;
  readonly currentKey: string | null;
  readonly focusedKey: string | null;
  /** Per index: the label of the group the row starts, else null. Null when the list has no groups. */
  readonly sections: readonly (CopyText | null)[] | null;
  readonly cue: 'tick' | 'content';
  /** Makes each row's intent handlers from its key (`rowIntent`), or none. */
  readonly rowIntent: LinkIntent | undefined;
  readonly header: ReactNode;
  readonly footer: ReactNode;
  readonly keyOf: (item: unknown) => string;
  readonly renderRow: (
    item: unknown,
    state: { readonly focused: boolean; readonly selected: boolean; readonly current: boolean },
  ) => ReactNode;
  readonly attachRow: (key: string, element: HTMLDivElement) => () => void;
  readonly onRowClick: (key: string, event: MouseEvent<HTMLElement>) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  readonly onListFocus: (event: FocusEvent<HTMLElement>) => void;
  readonly onListBlur: (event: FocusEvent<HTMLElement>) => void;
  /** A wheel, touch or pointer gesture on the scroller: the user is scrolling, stop chasing a keyboard target. */
  readonly onUserScroll: () => void;
}

/** Whether a row is selected: in the set (multiple selection), else the one `selectedKey`. */
const isSelected = (context: ListContext, key: string): boolean =>
  context.selectedKeys === null ? key === context.selectedKey : context.selectedKeys.has(key);

// ── Virtuoso parts: module scope (stable identity — Virtuoso remounts parts whose type changes) ───────

function Scroller({ context, tabIndex: _tabIndex, ref, ...props }: ScrollerProps & { readonly context: ListContext }) {
  // The listbox holds the tab stop; the scroller must not be a second one. An explicit -1 (not just no
  // tabindex): Firefox puts every scrollable container in the Tab order unless told otherwise.
  return (
    <ScrollAreaViewport
      {...props}
      {...(ref === undefined ? {} : { ref })}
      tabIndex={-1}
      onWheel={context.onUserScroll}
      onTouchStart={context.onUserScroll}
      onPointerDown={context.onUserScroll}
    />
  );
}

function List({ context, ref, children, style, 'data-testid': testId }: ListProps & { readonly context: ListContext }) {
  return (
    <ListboxBase
      ref={ref}
      label={context.label}
      tabIndex={context.containerHasStop && context.count > 0 ? 0 : -1}
      aria-multiselectable={context.selectedKeys === null ? undefined : true}
      style={style}
      data-testid={testId}
      className={styles['list']}
      onKeyDown={context.onKeyDown}
      onFocus={context.onListFocus}
      onBlur={context.onListBlur}
    >
      {children}
    </ListboxBase>
  );
}

function Item({ context, item, children, style, ...data }: ItemProps<unknown> & { readonly context: ListContext }) {
  const key = context.keyOf(item);
  const index = data['data-item-index'];
  const { attachRow } = context;
  // A row that opens something (rowIntent) reports hover, focus and presses like a link does.
  const intent = useIntentHandlers(context.rowIntent, key);
  // Stable per row: a changing callback would detach/re-attach on every render and look like an unmount.
  const rowRef = useCallback(
    (element: HTMLDivElement | null) => (element === null ? undefined : attachRow(key, element)),
    [attachRow, key],
  );
  const option = (measured: boolean) => (
    <ListboxOptionBase
      ref={rowRef}
      {...(measured ? { ...data, style } : {})}
      data-key={key}
      selected={isSelected(context, key)}
      current={key === context.currentKey}
      tabIndex={!context.containerHasStop && key === context.activeKey ? 0 : -1}
      cue={context.cue}
      aria-posinset={index + 1}
      aria-setsize={context.setSize}
      className={styles['option']}
      {...intent}
      onClick={(event) => {
        context.onRowClick(key, event);
      }}
      onKeyDown={context.onKeyDown}
    >
      {children}
    </ListboxOptionBase>
  );
  if (context.sections === null) return option(true);
  // Grouped: Virtuoso measures the wrapper (its data attributes and style), which holds the label and the option.
  const section = context.sections[index] ?? null;
  return (
    <div {...data} style={style} className={cx(styles['entry'], index === 0 && styles['first'])}>
      {section === null ? null : (
        <div className={styles['section']} aria-hidden="true">
          {section}
        </div>
      )}
      {option(false)}
    </div>
  );
}

function Header({ context }: { readonly context: ListContext }) {
  return context.header === undefined ? null : context.header;
}

function Footer({ context }: { readonly context: ListContext }) {
  return context.footer === undefined ? null : context.footer;
}

const COMPONENTS: Components<unknown, ListContext> = { Scroller, List, Item, Header, Footer };

interface RowContentProps {
  readonly item: unknown;
  readonly focused: boolean;
  readonly selected: boolean;
  readonly current: boolean;
  readonly renderRow: ListContext['renderRow'];
}

/**
 * The caller's row content, memoized on what it receives: a focus move re-renders the two rows whose
 * `focused` flag changed (not every visible row), and an `items` update only the rows whose item changed.
 * Every Item still re-renders when the context changes, but that is a cheap option wrapper.
 */
const RowContent = memo(function RowContent({ item, focused, selected, current, renderRow }: RowContentProps) {
  return renderRow(item, { focused, selected, current });
});

const itemContent = (_index: number, item: unknown, context: ListContext): ReactNode => {
  const key = context.keyOf(item);
  return (
    <RowContent
      item={item}
      focused={key === context.focusedKey}
      selected={isSelected(context, key)}
      current={key === context.currentKey}
      renderRow={context.renderRow}
    />
  );
};

/**
 * The listbox a row belongs to, from the DOM rather than a ref: while Virtuoso re-renders, rows attach before
 * the list's own (re-created) ref callback runs, so the ref can be momentarily null.
 */
const listboxOf = (row: HTMLElement): HTMLElement | null => row.parentElement?.closest('[role="listbox"]') ?? null;

/** How long a keyboard move keeps chasing its target row while Virtuoso measures (ms). */
const NAVIGATION_SETTLE_MS = 1000;

const EMPTY_KEYS: ReadonlySet<string> = new Set();

const sameKeys = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
  a.size === b.size && [...a].every((key) => b.has(key));

// ── VirtualList ─────────────────────────────────────────────────────────────────────────────────────

export function VirtualList<T>({
  items,
  getKey,
  renderItem,
  label,
  selectedKey = null,
  currentKey = null,
  hasMore = false,
  onActivate,
  onEndReached,
  footer,
  header,
  estimateItemHeight,
  sectionOf,
  selectionCue = 'tick',
  rowIntent,
  selectedKeys,
  onSelectedKeysChange,
  ref,
}: VirtualListProps<T>) {
  /** Multiple selection is on: the set (empty when the caller gave none). */
  const multiKeys = onSelectedKeysChange === undefined ? null : (selectedKeys ?? EMPTY_KEYS);
  /** The row a Shift+click or Shift+arrow extends from (the last row toggled by the user). */
  const anchorKey = useRef<string | null>(null);
  const virtuoso = useRef<VirtuosoHandle>(null);
  const rows = useRef(new Map<string, HTMLDivElement>());
  /** Row to focus as soon as it is mounted (keyboard navigation to a virtualized row). */
  const pendingFocus = useRef<string | null>(null);
  /** The row whose unmount parked focus on the container: it gets focus back when it mounts again. */
  const parkedKey = useRef<string | null>(null);
  /** The container is being focused by us (parking), not by the user: do not redirect to the active row. */
  const parking = useRef(false);
  /**
   * The target of the last keyboard move while it settles. Virtuoso can mount a far row for a jump and then
   * drop it again after measuring real row heights; until the deadline (or a user scroll gesture) the
   * target is scrolled back into view if that happens.
   */
  const navigation = useRef<{ readonly key: string; readonly until: number } | null>(null);

  const [lastFocusedKey, setLastFocusedKey] = useState<string | null>(null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [renderedKeys, setRenderedKeys] = useState<ReadonlySet<string>>(() => new Set());

  const keys = useMemo(() => items.map(getKey), [items, getKey]);
  /** The label above each row that starts a group (null elsewhere); null for a list without groups. */
  const sections = useMemo(() => {
    if (sectionOf === undefined) return null;
    const labels = items.map(sectionOf);
    return labels.map((label, index) => (index === 0 || label !== labels[index - 1] ? label : null));
  }, [items, sectionOf]);
  const indexByKey = useMemo(() => new Map(keys.map((key, index) => [key, index])), [keys]);
  const known = (key: string | null): string | null => (key !== null && indexByKey.has(key) ? key : null);
  const activeKey =
    known(lastFocusedKey) ?? (multiKeys === null ? known(selectedKey) : null) ?? known(currentKey) ?? keys[0] ?? null;
  const containerHasStop = activeKey === null || !renderedKeys.has(activeKey);

  /**
   * Render-time values for the event handlers below, which read them through this ref so they keep one
   * identity: a handler that changed with every focus move, scroll step or `items` update would change the
   * Virtuoso context and re-render every visible row.
   */
  const latest = useRef({ items, keys, indexByKey, activeKey, onActivate, multiKeys, onSelectedKeysChange, page: 1 });
  useLayoutEffect(() => {
    latest.current = {
      items,
      keys,
      indexByKey,
      activeKey,
      onActivate,
      multiKeys,
      onSelectedKeysChange,
      page: Math.max(1, renderedKeys.size - 1),
    };
  });

  /**
   * Multiple selection. `toggle`: flips `key` and makes it the anchor. `range`: every row from the anchor to `key`
   * takes `key`'s new state (Shift+click, Shift+Space). `extend`: the same rows join the selection (Shift+arrows).
   * Without an anchor a range is a toggle.
   */
  const toggle = useCallback((key: string, mode: 'toggle' | 'range' | 'extend') => {
    const { multiKeys: current, onSelectedKeysChange: change, keys: order, indexByKey: index } = latest.current;
    if (current === null || change === undefined) return;
    const next = new Set(current);
    const anchor = anchorKey.current;
    const from = anchor === null ? undefined : index.get(anchor);
    const to = index.get(key);
    if (mode !== 'toggle' && from !== undefined && to !== undefined) {
      const on = mode === 'extend' || !current.has(key);
      for (const rowKey of order.slice(Math.min(from, to), Math.max(from, to) + 1)) {
        if (on) next.add(rowKey);
        else next.delete(rowKey);
      }
    } else {
      if (next.has(key)) next.delete(key);
      else next.add(key);
      anchorKey.current = key;
    }
    change(next);
  }, []);

  const focusRow = useCallback((key: string): boolean => {
    const element = rows.current.get(key);
    if (element === undefined) return false;
    element.focus({ preventScroll: true });
    pendingFocus.current = null;
    return true;
  }, []);

  /** Brings a row into view: exact first/last positions for Home/End, minimal scrolling otherwise. */
  const reveal = useCallback(
    (index: number, last: number, key: string) => {
      const handle = virtuoso.current;
      if (handle === null) return;
      if (index === 0) handle.scrollToIndex({ index: 0, align: 'start' });
      else if (index === last) handle.scrollToIndex({ index: 'LAST', align: 'end' });
      else {
        handle.scrollIntoView({
          index,
          done: () => {
            if (pendingFocus.current === key) focusRow(key);
            // Virtuoso judged the row in view from a scrollTop that can lag a held key: scroll it the rest of
            // the way in if it is still cut off, once this frame has laid it out (../lib/reveal-clipped-row.ts).
            requestAnimationFrame(() => {
              const element = rows.current.get(key);
              if (element !== undefined && navigation.current?.key === key) revealClippedRow(element);
            });
          },
        });
      }
    },
    [focusRow],
  );

  const moveTo = useCallback(
    (index: number) => {
      const { keys: current } = latest.current;
      const key = current[index];
      if (key === undefined) return;
      setLastFocusedKey(key);
      parkedKey.current = null;
      pendingFocus.current = key;
      navigation.current = { key, until: performance.now() + NAVIGATION_SETTLE_MS };
      reveal(index, current.length - 1, key);
      // Already mounted (the common case): focus now; Virtuoso still scrolls it fully into view.
      focusRow(key);
    },
    [focusRow, reveal],
  );

  const attachRow = useCallback(
    (key: string, element: HTMLDivElement): (() => void) => {
      rows.current.set(key, element);
      if (pendingFocus.current === key) {
        focusRow(key);
      } else if (parkedKey.current === key && document.activeElement === listboxOf(element)) {
        // "Restore on remount": the row that lost focus by unmounting gets it back.
        parkedKey.current = null;
        element.focus({ preventScroll: true });
      }
      return () => {
        if (rows.current.get(key) === element) rows.current.delete(key);
        // Runs before React removes the node: focus can still be moved off it without passing through <body>.
        const listbox = listboxOf(element);
        if (element.contains(document.activeElement) && listbox !== null) {
          parkedKey.current = key;
          parking.current = true;
          listbox.focus({ preventScroll: true });
          parking.current = false;
        }
        // A keyboard target dropped while settling (not a user scroll): bring it back; it refocuses on mount.
        const target = navigation.current;
        if (target?.key === key && performance.now() < target.until) {
          pendingFocus.current = key;
          requestAnimationFrame(() => {
            const { indexByKey: current } = latest.current;
            const index = current.get(key);
            if (navigation.current === target && index !== undefined) reveal(index, current.size - 1, key);
          });
        }
      };
    },
    [focusRow, reveal],
  );

  const onUserScroll = useCallback(() => {
    navigation.current = null;
    pendingFocus.current = null;
    // Virtuoso retries a scroll to a row while its sizes keep changing (up to 1.2 s, renewed by every change):
    // a user scrolling through rows that are still being measured would be pulled back to that row each time.
    // The gesture ends it (react-virtuoso as packages/react-virtuoso ships it).
    virtuoso.current?.cancelScrollToIndex();
  }, []);

  const activate = useCallback((key: string) => {
    const { indexByKey: current, items: list, onActivate: handler } = latest.current;
    const index = current.get(key);
    const item = index === undefined ? undefined : list[index];
    if (item !== undefined) handler?.(item);
  }, []);

  const onRowClick = useCallback(
    (key: string, event: MouseEvent<HTMLElement>) => {
      setLastFocusedKey(key);
      const target = event.target;
      if (
        latest.current.multiKeys !== null &&
        target instanceof Element &&
        target.closest('[data-list-toggle]') !== null
      ) {
        toggle(key, event.shiftKey ? 'range' : 'toggle');
        return;
      }
      activate(key);
    },
    [activate, toggle],
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (event.defaultPrevented || event.altKey) return;
      const { activeKey, indexByKey, keys, page, multiKeys: chosen, onSelectedKeysChange: change } = latest.current;
      const multi = chosen !== null && change !== undefined;
      if (event.ctrlKey || event.metaKey) {
        // Mod+A selects every loaded row (a list of checked rows); other modified keys belong to the page.
        if (multi && event.key.toLowerCase() === 'a' && !event.shiftKey) {
          event.preventDefault();
          change(new Set(keys));
        }
        return;
      }
      const current = activeKey === null ? -1 : (indexByKey.get(activeKey) ?? -1);
      const last = keys.length - 1;
      let target: number;
      switch (event.key) {
        case 'ArrowDown':
          target = Math.min(last, current + 1);
          break;
        case 'ArrowUp':
          target = Math.max(0, current - 1);
          break;
        case 'Home':
          target = 0;
          break;
        case 'End':
          target = last;
          break;
        case 'PageDown':
          target = Math.min(last, current + page);
          break;
        case 'PageUp':
          target = Math.max(0, current - page);
          break;
        case 'Enter':
        case ' ':
          // Only a focused row activates (not the container while it holds the parked focus); with multiple
          // selection Space toggles the row instead.
          if (activeKey !== null && event.target instanceof HTMLElement && event.target.dataset['key'] !== undefined) {
            event.preventDefault();
            if (multi && event.key === ' ') toggle(activeKey, event.shiftKey ? 'range' : 'toggle');
            else activate(activeKey);
          }
          return;
        default:
          return;
      }
      event.preventDefault();
      if (last < 0) return;
      // Shift+ArrowUp/Down with multiple selection: the row moved to joins the selection (from the anchor).
      if (multi && event.shiftKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        const targetKey = keys[target];
        if (activeKey !== null && anchorKey.current === null) anchorKey.current = activeKey;
        if (targetKey !== undefined) {
          if (activeKey !== null && !chosen.has(activeKey)) toggle(activeKey, 'toggle');
          toggle(targetKey, 'extend');
        }
      }
      moveTo(target);
    },
    [activate, moveTo, toggle],
  );

  const onListFocus = useCallback(
    (event: FocusEvent<HTMLElement>) => {
      const rowKey = event.target.dataset['key'];
      if (rowKey !== undefined) {
        setFocusedKey(rowKey);
        setLastFocusedKey(rowKey);
        return;
      }
      setFocusedKey(null);
      // The user tabbed onto the container (its row was virtualized away): bring the row back and focus it.
      const { activeKey, indexByKey } = latest.current;
      if (event.target === event.currentTarget && !parking.current && activeKey !== null) {
        const index = indexByKey.get(activeKey);
        if (index !== undefined) moveTo(index);
      }
    },
    [moveTo],
  );

  const onListBlur = useCallback((event: FocusEvent<HTMLElement>) => {
    // The listbox is the handler's currentTarget (a ref to it can be momentarily null while Virtuoso re-renders).
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    if (parking.current) return;
    setFocusedKey(null);
    parkedKey.current = null;
    navigation.current = null;
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      scrollToKey(key, align = 'start') {
        const index = indexByKey.get(key);
        if (index !== undefined) virtuoso.current?.scrollToIndex({ index, align });
      },
      focusKey(key) {
        const index = indexByKey.get(key);
        if (index !== undefined) moveTo(index);
      },
      activeKey() {
        return latest.current.activeKey;
      },
    }),
    [indexByKey, moveTo],
  );

  const context = useMemo<ListContext>(
    () => ({
      label,
      count: items.length,
      setSize: hasMore ? -1 : items.length,
      activeKey,
      containerHasStop,
      selectedKey,
      selectedKeys: multiKeys,
      currentKey,
      focusedKey,
      sections,
      cue: selectionCue,
      rowIntent,
      header,
      footer,
      keyOf: getKey as (item: unknown) => string,
      renderRow: renderItem as ListContext['renderRow'],
      attachRow,
      onRowClick,
      onKeyDown,
      onListFocus,
      onListBlur,
      onUserScroll,
    }),
    [
      label,
      items.length,
      hasMore,
      activeKey,
      containerHasStop,
      selectedKey,
      multiKeys,
      currentKey,
      focusedKey,
      sections,
      selectionCue,
      rowIntent,
      header,
      footer,
      getKey,
      renderItem,
      attachRow,
      onRowClick,
      onKeyDown,
      onListFocus,
      onListBlur,
      onUserScroll,
    ],
  );

  const computeItemKey = useCallback((_index: number, item: unknown) => getKey(item as T), [getKey]);
  const endReached = useCallback(() => {
    onEndReached?.();
  }, [onEndReached]);
  // A new set only when its membership changes (sameKeys): a scroll step that keeps the same rows mounted
  // costs no render, and one that changes them re-renders the list, not the rows (context is unchanged
  // unless the tab stop moves between the active row and the container).
  const itemsRendered = useCallback(
    (rendered: readonly { readonly data?: unknown }[]) => {
      const next = new Set<string>();
      for (const entry of rendered) if (entry.data !== undefined) next.add(getKey(entry.data as T));
      setRenderedKeys((previous) => (sameKeys(previous, next) ? previous : next));
    },
    [getKey],
  );

  return (
    <Virtuoso<unknown, ListContext>
      ref={virtuoso}
      data={items}
      context={context}
      components={COMPONENTS}
      computeItemKey={computeItemKey}
      itemContent={itemContent}
      {...(estimateItemHeight === undefined ? {} : { defaultItemHeight: estimateItemHeight })}
      endReached={endReached}
      itemsRendered={itemsRendered}
    />
  );
}

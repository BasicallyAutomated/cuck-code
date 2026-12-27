/**
 * VirtualTree — the APG tree view for long hierarchies, virtualized with react-virtuoso. Every visible item is one
 * flat row (no nested groups) stating its place: `aria-level`, `aria-setsize`, `aria-posinset`, and `aria-expanded`
 * on parents. The keyboard is Tree's (the shared model in ../../Tree/tree-keys.ts) plus PageUp/PageDown:
 *  - Down/Up, Home/End, PageDown/PageUp move; Right/Left open, enter, close or leave a parent (mirrored in
 *    right-to-left text); `*` opens every sibling; typing jumps to the next item starting with the letters;
 *  - Enter/Space or a click selects (`onSelect`); a click on a parent's chevron only toggles it;
 *  - the caller's own keys first (`onItemKeyDown`: F2, Delete, the menu key), and right-clicks (`onItemContextMenu`).
 * One tab stop, like VirtualList: the last-focused row, else the selected one, else the first. When that row is
 * virtualized away the tree container takes the stop (focusing it brings the row back and focuses it), and when the
 * FOCUSED row unmounts, focus parks on the container and returns to the row when it mounts again — never on <body>.
 *
 * Lazy children: a parent whose `getChildren` answers null is not loaded; while it is expanded a "Loading…" row
 * sits under it (a disabled item the keyboard skips) and the parent is `aria-busy`.
 */
import {
  memo,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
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
import { t } from '../../adapters/strings.ts';
import type { CopyText } from '../../strings/copy-text.ts';
import type { VirtualTreeProps, VirtualTreeRowState } from '../../types.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { revealClippedRow } from '../../lib/reveal-clipped-row.ts';
import { cx } from '../../lib/cx.ts';
import pressable from '../../primitives/pressable.module.css';
import { TreeBase, TreeItemBase } from '../../primitives/TreeBase.tsx';
import { ScrollAreaViewport } from '../../ScrollArea/ScrollAreaViewport.tsx';
import { Spinner } from '../../Spinner/Spinner.tsx';
import { NO_TYPEAHEAD, treeKeyAction, type TreeKeyEntry, type TypeaheadState } from '../../Tree/tree-keys.ts';
import styles from './VirtualTree.module.css';

/** One rendered row: an item, or the loading row under an expanded parent whose children are not there yet. */
interface Row {
  readonly kind: 'item' | 'loading';
  readonly id: string;
  /** The caller's item (unknown here: the parts below are module-level and not generic). */
  readonly item: unknown;
  readonly level: number;
  readonly setSize: number;
  readonly posInSet: number;
  readonly expanded: boolean | undefined;
  /** An expanded parent still loading its children. */
  readonly busy: boolean;
}

interface Flat<T> {
  readonly rows: readonly Row[];
  /** The keyboard's view: item rows only, with their parent and siblings. */
  readonly entries: readonly TreeKeyEntry<T>[];
  readonly entryIndex: ReadonlyMap<string, number>;
  readonly rowIndex: ReadonlyMap<string, number>;
}

/** The visible rows, in order: every item whose ancestors are all expanded. */
function flatten<T>(
  roots: readonly T[],
  getId: (item: T) => string,
  getChildren: (item: T) => readonly T[] | null | undefined,
  expanded: ReadonlySet<string>,
): Flat<T> {
  const rows: Row[] = [];
  const entries: TreeKeyEntry<T>[] = [];
  const walk = (level: readonly T[], parent: T | null, depth: number): void => {
    level.forEach((item, position) => {
      const id = getId(item);
      const children = getChildren(item);
      const isParent = children !== undefined;
      const open = isParent && expanded.has(id);
      rows.push({
        kind: 'item',
        id,
        item,
        level: depth,
        setSize: level.length,
        posInSet: position + 1,
        expanded: isParent ? open : undefined,
        busy: open && children === null,
      });
      entries.push({ node: item, parent, siblings: level });
      if (!open) return;
      if (children === null) {
        rows.push({
          kind: 'loading',
          id: `${id}\u0000loading`,
          item: null,
          level: depth + 1,
          setSize: 1,
          posInSet: 1,
          expanded: undefined,
          busy: false,
        });
      } else {
        walk(children, item, depth + 1);
      }
    });
  };
  walk(roots, null, 1);
  return {
    rows,
    entries,
    entryIndex: new Map(entries.map((entry, index) => [getId(entry.node), index])),
    rowIndex: new Map(rows.map((row, index) => [row.id, index])),
  };
}

interface TreeContext {
  readonly label: CopyText;
  readonly count: number;
  readonly activeId: string | null;
  readonly containerHasStop: boolean;
  readonly selectedId: string | null;
  readonly focusedId: string | null;
  readonly renderRow: (item: unknown, state: VirtualTreeRowState) => ReactNode;
  readonly isDisabled: (item: unknown) => boolean;
  readonly attachRow: (id: string, element: HTMLDivElement) => () => void;
  readonly onRowClick: (id: string, event: MouseEvent<HTMLDivElement>) => void;
  readonly onRowKeyDown: (id: string, event: KeyboardEvent<HTMLDivElement>) => void;
  readonly onRowContextMenu: (id: string, event: MouseEvent<HTMLDivElement>) => void;
  readonly onTreeKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  readonly onTreeFocus: (event: FocusEvent<HTMLElement>) => void;
  readonly onTreeBlur: (event: FocusEvent<HTMLElement>) => void;
  readonly onUserScroll: () => void;
}

// ── Virtuoso parts: module scope (stable identity — Virtuoso remounts parts whose type changes) ───────

function Scroller({ context, tabIndex: _tabIndex, ref, ...props }: ScrollerProps & { readonly context: TreeContext }) {
  // The tree holds the tab stop; the scroller must not be a second one (Firefox tabs to scrollers by default).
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

function List({ context, ref, children, style, 'data-testid': testId }: ListProps & { readonly context: TreeContext }) {
  return (
    <TreeBase
      ref={ref}
      label={context.label}
      tabIndex={context.containerHasStop && context.count > 0 ? 0 : -1}
      style={style}
      data-testid={testId}
      className={cx(pressable['focus-ring-inset'], styles['tree'])}
      onKeyDown={context.onTreeKeyDown}
      onFocus={context.onTreeFocus}
      onBlur={context.onTreeBlur}
    >
      {children}
    </TreeBase>
  );
}

function Item({ context, item, children, style, ...data }: ItemProps<Row> & { readonly context: TreeContext }) {
  const { id } = item;
  const { attachRow } = context;
  const rowRef = useCallback(
    (element: HTMLDivElement | null) => (element === null ? undefined : attachRow(id, element)),
    [attachRow, id],
  );
  const loading = item.kind === 'loading';
  const disabled = loading || context.isDisabled(item.item);
  return (
    <TreeItemBase
      {...data}
      ref={rowRef}
      style={style}
      data-id={loading ? undefined : id}
      tabIndex={!loading && !context.containerHasStop && id === context.activeId ? 0 : -1}
      selected={!loading && id === context.selectedId}
      expanded={item.expanded}
      disabled={disabled}
      aria-level={item.level}
      aria-setsize={item.setSize}
      aria-posinset={item.posInSet}
      aria-busy={item.busy ? true : undefined}
      className={cx(pressable['pressable'], pressable['item'], pressable['inset'], styles['item'])}
      onClick={(event) => {
        if (!loading) context.onRowClick(id, event);
      }}
      onKeyDown={(event) => {
        if (!loading) context.onRowKeyDown(id, event);
      }}
      onContextMenu={(event) => {
        if (!loading) context.onRowContextMenu(id, event);
      }}
    >
      <span className={styles['row']} style={{ '--_depth': item.level - 1 } as CSSProperties}>
        <span
          className={cx(styles['toggle'], item.expanded === true && styles['open'])}
          data-toggle={item.expanded === undefined ? undefined : ''}
        >
          {item.expanded === undefined ? null : <Icon name="disclosure" size="sm" />}
        </span>
        <span className={styles['content']}>{children}</span>
      </span>
    </TreeItemBase>
  );
}

const COMPONENTS: Components<Row, TreeContext> = { Scroller, List, Item };

interface RowContentProps {
  readonly row: Row;
  readonly selected: boolean;
  readonly focused: boolean;
  readonly renderRow: TreeContext['renderRow'];
}

/** The caller's row content, memoized on what it receives (a focus move re-renders two rows, not all). */
const RowContent = memo(function RowContent({ row, selected, focused, renderRow }: RowContentProps) {
  if (row.kind === 'loading') {
    return (
      <span className={styles['loading']}>
        <Spinner size="sm" />
        {t('ui.code.tree.loading')}
      </span>
    );
  }
  return renderRow(row.item, { level: row.level, expanded: row.expanded, selected, focused });
});

const itemContent = (_index: number, row: Row, context: TreeContext): ReactNode => (
  <RowContent
    row={row}
    selected={row.id === context.selectedId}
    focused={row.id === context.focusedId}
    renderRow={context.renderRow}
  />
);

/** The tree a row belongs to, from the DOM (a ref to it can be momentarily null while Virtuoso re-renders). */
const treeOf = (row: HTMLElement): HTMLElement | null => row.parentElement?.closest('[role="tree"]') ?? null;

/** Keys that, pressed on the container while it holds the parked tab stop, bring the active row back. */
const NAVIGATION_KEYS: ReadonlySet<string> = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp']);

/** How long a keyboard move keeps chasing its target row while Virtuoso measures (ms). */
const NAVIGATION_SETTLE_MS = 1000;

const sameIds = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
  a.size === b.size && [...a].every((id) => b.has(id));

const never = (): boolean => false;

export function VirtualTree<T>({
  label,
  roots,
  getId,
  getLabel,
  getChildren,
  renderItem,
  isDisabled = never,
  selectedId = null,
  onSelect,
  expandedIds,
  defaultExpandedIds = [],
  onExpandedChange,
  onItemKeyDown,
  onItemContextMenu,
  estimateItemHeight,
  ref,
}: VirtualTreeProps<T>) {
  const virtuoso = useRef<VirtuosoHandle>(null);
  const rows = useRef(new Map<string, HTMLDivElement>());
  const pendingFocus = useRef<string | null>(null);
  const parkedId = useRef<string | null>(null);
  const parking = useRef(false);
  const navigation = useRef<{ readonly id: string; readonly until: number } | null>(null);
  const typeahead = useRef<TypeaheadState>(NO_TYPEAHEAD);

  const [ownExpanded, setOwnExpanded] = useState<readonly string[]>(defaultExpandedIds);
  const expanded = useMemo(() => new Set(expandedIds ?? ownExpanded), [expandedIds, ownExpanded]);
  const flat = useMemo(() => flatten(roots, getId, getChildren, expanded), [roots, getId, getChildren, expanded]);

  const [lastFocusedId, setLastFocusedId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [renderedIds, setRenderedIds] = useState<ReadonlySet<string>>(() => new Set());

  const known = (id: string | null): string | null => (id !== null && flat.entryIndex.has(id) ? id : null);
  const firstEntry = flat.entries[0];
  const activeId =
    known(lastFocusedId) ?? known(selectedId) ?? (firstEntry === undefined ? null : getId(firstEntry.node));
  const containerHasStop = activeId === null || !renderedIds.has(activeId);

  /** Render-time values for the handlers, read through a ref so the handlers keep one identity. */
  const latest = useRef({
    flat,
    expanded,
    activeId,
    page: 1,
    getId,
    getLabel,
    getChildren,
    isDisabled,
    onSelect,
    onItemKeyDown,
    onItemContextMenu,
    onExpandedChange,
    controlled: expandedIds !== undefined,
  });
  useLayoutEffect(() => {
    latest.current = {
      flat,
      expanded,
      activeId,
      page: Math.max(1, renderedIds.size - 1),
      getId,
      getLabel,
      getChildren,
      isDisabled,
      onSelect,
      onItemKeyDown,
      onItemContextMenu,
      onExpandedChange,
      controlled: expandedIds !== undefined,
    };
  });

  const setExpanded = useCallback((next: ReadonlySet<string>) => {
    const list = [...next];
    if (!latest.current.controlled) setOwnExpanded(list);
    latest.current.onExpandedChange?.(list);
  }, []);

  const toggle = useCallback(
    (id: string, open: boolean) => {
      const next = new Set(latest.current.expanded);
      if (open) next.add(id);
      else next.delete(id);
      setExpanded(next);
    },
    [setExpanded],
  );

  const focusRow = useCallback((id: string): boolean => {
    const element = rows.current.get(id);
    if (element === undefined) return false;
    element.focus({ preventScroll: true });
    pendingFocus.current = null;
    return true;
  }, []);

  const reveal = useCallback(
    (id: string) => {
      const handle = virtuoso.current;
      const index = latest.current.flat.rowIndex.get(id);
      if (handle === null || index === undefined) return;
      const last = latest.current.flat.rows.length - 1;
      if (index === 0) handle.scrollToIndex({ index: 0, align: 'start' });
      else if (index === last) handle.scrollToIndex({ index: 'LAST', align: 'end' });
      else {
        handle.scrollIntoView({
          index,
          done: () => {
            if (pendingFocus.current === id) focusRow(id);
            // Virtuoso judged the row in view from a scrollTop that can lag a held key: scroll it the rest of
            // the way in if it is still cut off, once this frame has laid it out (../../lib/reveal-clipped-row.ts).
            requestAnimationFrame(() => {
              const element = rows.current.get(id);
              if (element !== undefined && navigation.current?.id === id) revealClippedRow(element);
            });
          },
        });
      }
    },
    [focusRow],
  );

  const moveTo = useCallback(
    (id: string) => {
      setLastFocusedId(id);
      parkedId.current = null;
      pendingFocus.current = id;
      navigation.current = { id, until: performance.now() + NAVIGATION_SETTLE_MS };
      reveal(id);
      focusRow(id);
    },
    [focusRow, reveal],
  );

  const attachRow = useCallback(
    (id: string, element: HTMLDivElement): (() => void) => {
      rows.current.set(id, element);
      if (pendingFocus.current === id) {
        focusRow(id);
      } else if (parkedId.current === id && document.activeElement === treeOf(element)) {
        parkedId.current = null;
        element.focus({ preventScroll: true });
      }
      return () => {
        if (rows.current.get(id) === element) rows.current.delete(id);
        // Runs before React removes the node: focus moves off it without passing through <body>.
        const tree = treeOf(element);
        if (element.contains(document.activeElement) && tree !== null) {
          parkedId.current = id;
          parking.current = true;
          tree.focus({ preventScroll: true });
          parking.current = false;
        }
        const target = navigation.current;
        if (target?.id === id && performance.now() < target.until) {
          pendingFocus.current = id;
          requestAnimationFrame(() => {
            if (navigation.current === target) reveal(id);
          });
        }
      };
    },
    [focusRow, reveal],
  );

  const onUserScroll = useCallback(() => {
    navigation.current = null;
    pendingFocus.current = null;
    virtuoso.current?.cancelScrollToIndex();
  }, []);

  const itemOf = useCallback((id: string): T | undefined => {
    const { flat: current } = latest.current;
    const index = current.entryIndex.get(id);
    return index === undefined ? undefined : current.entries[index]?.node;
  }, []);

  const select = useCallback((item: T) => {
    if (!latest.current.isDisabled(item)) latest.current.onSelect?.(item);
  }, []);

  const onRowClick = useCallback(
    (id: string, event: MouseEvent<HTMLDivElement>) => {
      const item = itemOf(id);
      if (item === undefined) return;
      setLastFocusedId(id);
      if (event.target instanceof Element && event.target.closest('[data-toggle]') !== null) {
        toggle(id, !latest.current.expanded.has(id));
      } else {
        select(item);
      }
    },
    [itemOf, select, toggle],
  );

  const onRowKeyDown = useCallback(
    (id: string, event: KeyboardEvent<HTMLDivElement>) => {
      if (event.target !== event.currentTarget || event.defaultPrevented) return;
      const current = latest.current;
      const item = itemOf(id);
      if (item === undefined) return;
      if (current.onItemKeyDown?.(item, event) === true) {
        event.preventDefault();
        return;
      }
      const index = current.flat.entryIndex.get(id) ?? -1;
      const { action, typeahead: next } = treeKeyAction<T>({
        key: event.key,
        modified: event.ctrlKey || event.metaKey || event.altKey,
        timeStamp: event.timeStamp,
        rtl: getComputedStyle(event.currentTarget).direction === 'rtl',
        index,
        visible: current.flat.entries,
        isParent: (node) => current.getChildren(node) !== undefined,
        isOpen: (node) => current.expanded.has(current.getId(node)),
        firstChild: (node) => current.getChildren(node)?.[0],
        labelOf: current.getLabel,
        typeahead: typeahead.current,
        page: current.page,
      });
      typeahead.current = next;
      if (action === null) return;
      switch (action.kind) {
        case 'focus':
          moveTo(current.getId(action.node));
          break;
        case 'toggle':
          toggle(current.getId(action.node), action.open);
          break;
        case 'select':
          select(action.node);
          break;
        case 'expandAll': {
          const all = new Set(current.expanded);
          for (const node of action.nodes) all.add(current.getId(node));
          setExpanded(all);
          break;
        }
        case 'none':
          break;
      }
      event.preventDefault();
    },
    [itemOf, moveTo, select, setExpanded, toggle],
  );

  const onRowContextMenu = useCallback(
    (id: string, event: MouseEvent<HTMLDivElement>) => {
      const item = itemOf(id);
      if (item === undefined) return;
      setLastFocusedId(id);
      latest.current.onItemContextMenu?.(item, event);
    },
    [itemOf],
  );

  /** Keys on the container itself (it holds the parked stop): any navigation key brings the active row back. */
  const onTreeKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (event.target !== event.currentTarget) return;
      const { activeId: active } = latest.current;
      if (active !== null && NAVIGATION_KEYS.has(event.key)) {
        event.preventDefault();
        moveTo(active);
      }
    },
    [moveTo],
  );

  const onTreeFocus = useCallback(
    (event: FocusEvent<HTMLElement>) => {
      const rowId = event.target.dataset['id'];
      if (rowId !== undefined) {
        setFocusedId(rowId);
        setLastFocusedId(rowId);
        return;
      }
      setFocusedId(null);
      // The user tabbed onto the container (its row was virtualized away): bring the row back and focus it.
      const { activeId: active } = latest.current;
      if (event.target === event.currentTarget && !parking.current && active !== null) moveTo(active);
    },
    [moveTo],
  );

  const onTreeBlur = useCallback((event: FocusEvent<HTMLElement>) => {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    if (parking.current) return;
    setFocusedId(null);
    parkedId.current = null;
    navigation.current = null;
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      scrollToId(id) {
        const index = flat.rowIndex.get(id);
        if (index !== undefined) virtuoso.current?.scrollToIndex({ index, align: 'center' });
      },
      focusId(id) {
        if (flat.entryIndex.has(id)) moveTo(id);
      },
    }),
    [flat, moveTo],
  );

  const renderRow = renderItem as TreeContext['renderRow'];
  const disabledOf = isDisabled as TreeContext['isDisabled'];
  const context = useMemo<TreeContext>(
    () => ({
      label,
      count: flat.entries.length,
      activeId,
      containerHasStop,
      selectedId,
      focusedId,
      renderRow,
      isDisabled: disabledOf,
      attachRow,
      onRowClick,
      onRowKeyDown,
      onRowContextMenu,
      onTreeKeyDown,
      onTreeFocus,
      onTreeBlur,
      onUserScroll,
    }),
    [
      label,
      flat.entries.length,
      activeId,
      containerHasStop,
      selectedId,
      focusedId,
      renderRow,
      disabledOf,
      attachRow,
      onRowClick,
      onRowKeyDown,
      onRowContextMenu,
      onTreeKeyDown,
      onTreeFocus,
      onTreeBlur,
      onUserScroll,
    ],
  );

  const computeItemKey = useCallback((_index: number, row: Row) => row.id, []);
  const itemsRendered = useCallback((rendered: readonly { readonly data?: Row }[]) => {
    const next = new Set<string>();
    for (const entry of rendered) if (entry.data?.kind === 'item') next.add(entry.data.id);
    setRenderedIds((previous) => (sameIds(previous, next) ? previous : next));
  }, []);

  return (
    <div className={styles['virtual-tree']} data-ui="virtual-tree">
      <Virtuoso<Row, TreeContext>
        ref={virtuoso}
        data={flat.rows}
        context={context}
        components={COMPONENTS}
        computeItemKey={computeItemKey}
        itemContent={itemContent}
        {...(estimateItemHeight === undefined ? {} : { defaultItemHeight: estimateItemHeight })}
        itemsRendered={itemsRendered}
      />
    </div>
  );
}

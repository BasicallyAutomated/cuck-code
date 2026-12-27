/**
 * Tree — the APG tree view with single selection, on TreeBase/TreeItemBase (one tab stop, roving tabindex):
 *  - Down/Up: next/previous visible item; Home/End: first/last visible item;
 *  - Right: expands a closed parent, or moves into an open one; Left: closes an open parent, or moves to the
 *    parent (both mirrored in right-to-left text);
 *  - `*`: expands every sibling of the focused item; typing letters jumps to the next visible item starting
 *    with them (the letters typed within half a second add up);
 *  - Enter/Space or a click: selects (`onSelect`); a click on a parent's chevron only toggles it.
 * Disabled items can be focused (so they are found) but not selected. Collapsed children are not rendered.
 * Each item is named by its own label (`aria-labelledby`), never by the children nested inside it; a node's
 * `count` describes it (`aria-describedby`), its `tone` dot is decoration and `emphasis` sets the label semibold.
 */
import {
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import type { TreeNode, TreeProps } from '../types.ts';
import { CountBadge } from '../CountBadge/CountBadge.tsx';
import { Icon } from '../Icon/Icon.tsx';
import { cx } from '../lib/cx.ts';
import { TreeBase, TreeGroupBase, TreeItemBase } from '../primitives/TreeBase.tsx';
import { NO_TYPEAHEAD, treeKeyAction, type TreeKeyEntry } from './tree-keys.ts';
import styles from './Tree.module.css';

type Visible = TreeKeyEntry<TreeNode>;

const isParent = (node: TreeNode): boolean => node.children !== undefined;

/** The items on screen, in order: every node whose ancestors are all expanded. */
function visibleNodes(nodes: readonly TreeNode[], expanded: ReadonlySet<string>): Visible[] {
  const out: Visible[] = [];
  const walk = (level: readonly TreeNode[], parent: TreeNode | null): void => {
    for (const node of level) {
      out.push({ node, parent, siblings: level });
      if (node.children !== undefined && expanded.has(node.id)) walk(node.children, node);
    }
  };
  walk(nodes, null);
  return out;
}

export function Tree({
  label,
  nodes,
  selectedId = null,
  onSelect,
  expandedIds,
  defaultExpandedIds = [],
  onExpandedChange,
}: TreeProps) {
  const baseId = useId();
  const [ownExpanded, setOwnExpanded] = useState<readonly string[]>(defaultExpandedIds);
  const expanded = useMemo(() => new Set(expandedIds ?? ownExpanded), [expandedIds, ownExpanded]);
  const visible = useMemo(() => visibleNodes(nodes, expanded), [nodes, expanded]);
  const entries = useMemo(() => new Map(visible.map((entry) => [entry.node, entry])), [visible]);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const items = useRef(new Map<string, HTMLDivElement>());
  const typeahead = useRef(NO_TYPEAHEAD);

  // The tab stop: the focused item, else the selected one if visible, else the first.
  const stopId =
    visible.find((entry) => entry.node.id === focusedId)?.node.id ??
    visible.find((entry) => entry.node.id === selectedId)?.node.id ??
    visible[0]?.node.id;

  const setExpanded = (next: ReadonlySet<string>): void => {
    const list = [...next];
    if (expandedIds === undefined) setOwnExpanded(list);
    onExpandedChange?.(list);
  };
  const toggle = (node: TreeNode, open: boolean): void => {
    const next = new Set(expanded);
    if (open) next.add(node.id);
    else next.delete(node.id);
    setExpanded(next);
  };
  const focus = (node: TreeNode | undefined): void => {
    if (node === undefined) return;
    setFocusedId(node.id);
    items.current.get(node.id)?.focus();
  };
  const select = (node: TreeNode): void => {
    if (node.disabled !== true) onSelect?.(node);
  };

  const onKeyDown = (entry: Visible, event: KeyboardEvent<HTMLDivElement>): void => {
    // Keys bubble from nested items: only the focused item's own handler acts.
    if (event.target !== event.currentTarget) return;
    const { action, typeahead: next } = treeKeyAction<TreeNode>({
      key: event.key,
      modified: event.ctrlKey || event.metaKey || event.altKey,
      timeStamp: event.timeStamp,
      rtl: getComputedStyle(event.currentTarget).direction === 'rtl',
      index: visible.indexOf(entry),
      visible,
      isParent,
      isOpen: (node) => expanded.has(node.id),
      firstChild: (node) => node.children?.[0],
      labelOf: (node) => node.label,
      typeahead: typeahead.current,
    });
    typeahead.current = next;
    if (action === null) return;
    switch (action.kind) {
      case 'focus':
        focus(action.node);
        break;
      case 'toggle':
        toggle(action.node, action.open);
        break;
      case 'select':
        select(action.node);
        break;
      case 'expandAll': {
        const all = new Set(expanded);
        for (const node of action.nodes) all.add(node.id);
        setExpanded(all);
        break;
      }
      case 'none':
        break;
    }
    event.preventDefault();
  };

  const onClick = (entry: Visible, event: MouseEvent<HTMLDivElement>): void => {
    if (!(event.target instanceof Element) || event.target.closest('[role="treeitem"]') !== event.currentTarget) return;
    setFocusedId(entry.node.id);
    if (event.target.closest('[data-toggle]') !== null) toggle(entry.node, !expanded.has(entry.node.id));
    else select(entry.node);
  };

  const render = (level: readonly TreeNode[], depth: number): ReactNode =>
    level.map((node, position) => {
      const entry = entries.get(node);
      if (entry === undefined) return null;
      const parent = isParent(node);
      const open = parent && expanded.has(node.id);
      const labelId = `${baseId}-${node.id}`;
      const countId = node.count !== undefined && node.count > 0 ? `${labelId}-count` : undefined;
      return (
        <TreeItemBase
          key={node.id}
          ref={(element: HTMLDivElement | null) => {
            if (element === null) items.current.delete(node.id);
            else items.current.set(node.id, element);
          }}
          tabIndex={node.id === stopId ? 0 : -1}
          selected={node.id === selectedId}
          expanded={parent ? open : undefined}
          disabled={node.disabled}
          aria-labelledby={labelId}
          aria-describedby={countId}
          aria-level={depth}
          aria-setsize={level.length}
          aria-posinset={position + 1}
          className={styles['item']}
          onFocus={(event) => {
            if (event.target === event.currentTarget) setFocusedId(node.id);
          }}
          onKeyDown={(event) => {
            onKeyDown(entry, event);
          }}
          onClick={(event) => {
            onClick(entry, event);
          }}
        >
          <span className={styles['row']} style={{ '--_depth': depth - 1 } as CSSProperties}>
            <span className={cx(styles['toggle'], open && styles['open'])} data-toggle={parent ? '' : undefined}>
              {parent ? <Icon name="disclosure" size="sm" /> : null}
            </span>
            {node.icon !== undefined ? (
              <span className={styles['icon']}>
                <Icon name={node.icon} size="sm" />
              </span>
            ) : null}
            {node.tone !== undefined ? (
              <span className={cx(styles['dot'], styles[`dot-${node.tone}`])} aria-hidden="true" />
            ) : null}
            <span id={labelId} className={cx(styles['label'], node.emphasis === true && styles['emphasis'])}>
              {node.label}
            </span>
            {countId === undefined ? null : (
              <span id={countId} className={styles['count']}>
                <CountBadge
                  count={node.count ?? 0}
                  tone={node.emphasis === true ? 'accent' : 'neutral'}
                  {...(node.countLabel === undefined ? {} : { description: node.countLabel })}
                />
              </span>
            )}
          </span>
          {open && node.children !== undefined && node.children.length > 0 ? (
            <TreeGroupBase className={styles['group']}>{render(node.children, depth + 1)}</TreeGroupBase>
          ) : null}
        </TreeItemBase>
      );
    });

  return (
    <TreeBase label={label} className={styles['tree']}>
      {render(nodes, 1)}
    </TreeBase>
  );
}

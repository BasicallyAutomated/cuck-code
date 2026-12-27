/**
 * TreeBase / TreeItemBase / TreeGroupBase — the elements of an APG tree view (Tree): the `role="tree"`
 * container, its focusable `role="treeitem"` items with a roving tab stop, and the `role="group"` holding an
 * expanded item's children. The owner (Tree) passes the state attributes and the key and
 * click handlers; these only render them, so the interaction wiring stays in the primitives.
 */
import type { HTMLAttributes, KeyboardEvent, MouseEvent, Ref } from 'react';
import type { CopyText } from '../strings/copy-text.ts';

export interface TreeBaseProps extends Omit<HTMLAttributes<HTMLDivElement>, 'role' | 'aria-label'> {
  readonly ref?: Ref<HTMLDivElement> | undefined;
  readonly label: CopyText;
}

export function TreeBase({ ref, label, ...rest }: TreeBaseProps) {
  return <div {...rest} ref={ref} role="tree" aria-label={label} data-ui="tree" />;
}

/** The children of an expanded item. */
export function TreeGroupBase(props: Omit<HTMLAttributes<HTMLDivElement>, 'role'>) {
  return <div {...props} role="group" />;
}

export interface TreeItemBaseProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'role' | 'tabIndex' | 'onClick' | 'onKeyDown'
> {
  readonly ref?: Ref<HTMLDivElement> | undefined;
  /** 0 for the one item holding the tree's tab stop, -1 for the rest. */
  readonly tabIndex: 0 | -1;
  readonly selected: boolean;
  /** Parents only: whether its children show. */
  readonly expanded?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly onClick: (event: MouseEvent<HTMLDivElement>) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
}

export function TreeItemBase({ ref, tabIndex, selected, expanded, disabled, ...rest }: TreeItemBaseProps) {
  return (
    <div
      {...rest}
      ref={ref}
      role="treeitem"
      tabIndex={tabIndex}
      aria-selected={selected}
      aria-expanded={expanded}
      aria-disabled={disabled === true ? true : undefined}
      data-ui="tree-item"
    />
  );
}

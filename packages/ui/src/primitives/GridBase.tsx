/**
 * GridBase — the ONLY `role="grid"` in the app: a native `<table>` made an ARIA grid, as the WAI-ARIA date picker
 * dialog builds its month (Calendar). Its `<td>`s become gridcells, which carry `aria-selected`; focus and the
 * arrow keys live on the Pressable inside each cell (a roving tab stop the component manages).
 *
 * CompositeGridBase / CompositeGridRowBase / CompositeGridCellBase — the same APG grid built from divs, for
 * library composites that are not tables (EmojiPicker's EmojiGrid). The grid owns the key handling and is focusable
 * only programmatically (tabIndex -1); each cell holds one Pressable whose tabIndex the composite roves.
 */
import type { HTMLAttributes, KeyboardEvent, Ref, TableHTMLAttributes } from 'react';
import type { CopyText } from '../strings/copy-text.ts';

export interface GridBaseProps extends Omit<TableHTMLAttributes<HTMLTableElement>, 'role'> {
  readonly ref?: Ref<HTMLTableElement> | undefined;
}

export function GridBase({ ref, ...rest }: GridBaseProps) {
  return <table ref={ref} role="grid" {...rest} />;
}

export interface CompositeGridBaseProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'role' | 'tabIndex' | 'aria-label'
> {
  readonly ref?: Ref<HTMLDivElement> | undefined;
  readonly label: CopyText;
  readonly onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
}

export function CompositeGridBase({ ref, label, onKeyDown, ...rest }: CompositeGridBaseProps) {
  return <div {...rest} ref={ref} role="grid" aria-label={label} tabIndex={-1} onKeyDown={onKeyDown} />;
}

export function CompositeGridRowBase(props: Omit<HTMLAttributes<HTMLDivElement>, 'role'>) {
  return <div {...props} role="row" />;
}

export function CompositeGridCellBase(props: Omit<HTMLAttributes<HTMLDivElement>, 'role'>) {
  return <div {...props} role="gridcell" />;
}

/**
 * ListboxBase / ListboxOptionBase — the focusable container and rows of VirtualList (a single-select
 * listbox with a roving tab stop). Rows reuse the `item` palette from pressable.module.css, so list rows,
 * menu items and navigation items share one hover/selected/focus look.
 *
 * Rows are options: they must not contain interactive elements (axe nested-interactive); per-row actions
 * belong outside the list or in a context menu.
 */
import type { HTMLAttributes, KeyboardEvent, MouseEvent, Ref } from 'react';
import type { CopyText } from '../strings/copy-text.ts';
import { cx } from '../lib/cx.ts';
import pressable from './pressable.module.css';

export interface ListboxBaseProps extends Omit<HTMLAttributes<HTMLDivElement>, 'role' | 'tabIndex' | 'aria-label'> {
  readonly ref?: Ref<HTMLDivElement> | undefined;
  readonly label: CopyText;
  /** 0 while the container itself holds the list's tab stop (its active row is virtualized away), else -1. */
  readonly tabIndex: 0 | -1;
}

export function ListboxBase({ ref, label, tabIndex, className, ...rest }: ListboxBaseProps) {
  return (
    <div
      {...rest}
      ref={ref}
      role="listbox"
      aria-label={label}
      tabIndex={tabIndex}
      className={cx(pressable['focus-ring-inset'], className)}
    />
  );
}

export interface ListboxOptionBaseProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'role' | 'tabIndex' | 'onClick' | 'onKeyDown'
> {
  readonly ref?: Ref<HTMLDivElement> | undefined;
  readonly selected: boolean;
  /** The row for the page/view on screen (navigation lists): `aria-current="page"`, the selected look. */
  readonly current?: boolean | undefined;
  readonly tabIndex: 0 | -1;
  /** `content`: the row's content carries the selected/current cue, so the palette's tick is not drawn. */
  readonly cue?: 'tick' | 'content' | undefined;
  readonly onClick: (event: MouseEvent<HTMLDivElement>) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
}

export function ListboxOptionBase({
  ref,
  selected,
  current = false,
  tabIndex,
  cue = 'tick',
  className,
  onClick,
  onKeyDown,
  ...rest
}: ListboxOptionBaseProps) {
  return (
    <div
      {...rest}
      ref={ref}
      role="option"
      aria-selected={selected}
      aria-current={current ? 'page' : undefined}
      tabIndex={tabIndex}
      data-cue={cue === 'content' ? 'content' : undefined}
      data-ui="listbox-option"
      className={cx(pressable['pressable'], pressable['item'], pressable['inset'], className)}
      onClick={onClick}
      onKeyDown={onKeyDown}
    />
  );
}

/**
 * SheetGridBase / SheetGridCellBase — the spreadsheet grid's element and its cells (APG data grid with one tab
 * stop): the grid is the scroll container and the focus target, `aria-activedescendant` names the active cell, and
 * it receives every key, pointer and clipboard event (the cells carry `data-row` / `data-col`, so one set of
 * handlers serves them all). Cells are gridcells that are never focused themselves.
 *
 * Internal to packages/ui/src (SheetGrid and SheetCell compose them; they take className for the composite's look).
 */
import type { HTMLAttributes, Ref } from 'react';
import type { CopyText } from '../strings/copy-text.ts';
import { cx } from '../lib/cx.ts';
import pressable from './pressable.module.css';

export interface SheetGridBaseProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'role' | 'tabIndex' | 'aria-label' | 'aria-rowcount' | 'aria-colcount' | 'aria-activedescendant'
> {
  readonly ref?: Ref<HTMLDivElement> | undefined;
  readonly label: CopyText;
  /** Rows and columns of the whole sheet, its header row and column included. */
  readonly rowCount: number;
  readonly colCount: number;
  /** Id of the active cell (absent while it is scrolled out of the DOM). */
  readonly activeDescendant: string | undefined;
  readonly readOnly?: boolean | undefined;
}

export function SheetGridBase({
  ref,
  label,
  rowCount,
  colCount,
  activeDescendant,
  readOnly,
  className,
  ...rest
}: SheetGridBaseProps) {
  return (
    <div
      {...rest}
      ref={ref}
      role="grid"
      tabIndex={0}
      aria-label={label}
      aria-rowcount={rowCount}
      aria-colcount={colCount}
      aria-multiselectable
      aria-readonly={readOnly === true ? true : undefined}
      aria-activedescendant={activeDescendant}
      data-ui="sheet-grid"
      className={cx(pressable['focus-ring-inset'], className)}
    />
  );
}

export function SheetGridCellBase(props: Omit<HTMLAttributes<HTMLDivElement>, 'role'>) {
  return <div {...props} role="gridcell" />;
}

/**
 * Table family — data tables (markdown tables, settings lists). A wide table scrolls horizontally inside a
 * named, keyboard-scrollable region (`label`); header cells get `scope` from their section (columns in
 * TableHead, rows in TableBody).
 *
 * The `*Base` parts are internal (not exported from packages/ui/src): DataTable builds on them to add a sticky header, a
 * height cap, sort state on header cells and selected rows, through the same markup and stylesheet.
 */
import { createContext, use, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { CopyText } from '../strings/copy-text.ts';
import type { TableCellProps, TableProps, TableSectionProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import { Icon } from '../Icon/Icon.tsx';
import { ScrollBase } from '../primitives/ScrollBase.tsx';
import styles from './Table.module.css';

const SectionContext = createContext<'head' | 'body'>('body');

interface TableBaseProps {
  readonly children: ReactNode;
  readonly label?: CopyText | undefined;
  readonly scrollerClassName?: string | undefined;
  /** Names the <table> itself (DataTable), not only its scroll region. */
  readonly tableLabel?: CopyText | undefined;
  readonly busy?: boolean | undefined;
}

/** Which sides of a sideways scroller have more to show (none when it fits). */
interface Edges {
  readonly start: boolean;
  readonly end: boolean;
}
const FITS: Edges = { start: false, end: false };

/**
 * Follows a scroller's sideways position and size: the side with more content past it. Re-renders only when that
 * changes (a scroll that stays in the middle sets nothing). RTL scrolls negative: the distance is the same.
 */
function useScrollEdges(ref: RefObject<HTMLDivElement | null>): Edges {
  const [edges, setEdges] = useState<Edges>(FITS);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return undefined;
    const measure = (): void => {
      const room = element.scrollWidth - element.clientWidth;
      const at = Math.abs(element.scrollLeft);
      const next = { start: at > 1, end: room - at > 1 };
      setEdges((previous) => (previous.start === next.start && previous.end === next.end ? previous : next));
    };
    measure();
    element.addEventListener('scroll', measure, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => {
      element.removeEventListener('scroll', measure);
      observer?.disconnect();
    };
  }, [ref]);
  return edges;
}

/**
 * A wide table scrolls sideways in its box, and a small chevron on the side with more says so (A2.40, UI-SPEC § 7: a
 * clipped last column read as the end of the table). Decorative: the region is named and keyboard-scrollable.
 */
export function TableBase({ children, label, scrollerClassName, tableLabel, busy }: TableBaseProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const edges = useScrollEdges(scroller);
  return (
    <div className={styles['frame']}>
      <ScrollBase
        ref={scroller}
        {...(label === undefined ? {} : { regionLabel: label })}
        className={cx(styles['scroller'], scrollerClassName)}
      >
        <table className={styles['table']} aria-label={tableLabel} aria-busy={busy}>
          {children}
        </table>
      </ScrollBase>
      {edges.start ? (
        <span className={cx(styles['more'], styles['more-start'])} aria-hidden="true" data-ui="table-more">
          <Icon name="chevronLeft" size="sm" />
        </span>
      ) : null}
      {edges.end ? (
        <span className={cx(styles['more'], styles['more-end'])} aria-hidden="true" data-ui="table-more">
          <Icon name="chevronRight" size="sm" />
        </span>
      ) : null}
    </div>
  );
}

export function Table({ children, label }: TableProps) {
  return <TableBase label={label}>{children}</TableBase>;
}

export function TableHead({ children }: TableSectionProps) {
  return (
    <SectionContext value="head">
      <thead className={styles['head']}>{children}</thead>
    </SectionContext>
  );
}

export function TableBody({ children }: TableSectionProps) {
  return (
    <SectionContext value="body">
      <tbody>{children}</tbody>
    </SectionContext>
  );
}

export function TableRowBase({
  children,
  className,
  selected,
}: TableSectionProps & { readonly className?: string | undefined; readonly selected?: boolean | undefined }) {
  return (
    <tr className={cx(styles['row'], className)} data-selected={selected === true ? '' : undefined}>
      {children}
    </tr>
  );
}

export function TableRow({ children }: TableSectionProps) {
  return <TableRowBase>{children}</TableRowBase>;
}

interface TableCellBaseProps extends TableCellProps {
  readonly className?: string | undefined;
  readonly colSpan?: number | undefined;
  readonly 'aria-sort'?: 'ascending' | 'descending' | undefined;
}

export function TableCellBase({
  children,
  header = false,
  align = 'start',
  className: extra,
  colSpan,
  'aria-sort': sort,
}: TableCellBaseProps) {
  const section = use(SectionContext);
  const className = cx(styles['cell'], header && styles['header'], styles[`align-${align}`], extra);
  if (header) {
    return (
      <th scope={section === 'head' ? 'col' : 'row'} className={className} colSpan={colSpan} aria-sort={sort}>
        {children}
      </th>
    );
  }
  return (
    <td className={className} colSpan={colSpan}>
      {children}
    </td>
  );
}

export function TableCell(props: TableCellProps) {
  return <TableCellBase {...props} />;
}

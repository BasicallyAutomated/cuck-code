/**
 * Heading — h1–h6 with a size from the type scale (defaults follow the level) and a weight (semibold unless
 * set). Display sizes (xl and up) take the tight tracking; smaller ones keep the face's own spacing, where
 * tightening would close up the word spaces. `truncate` keeps it to one line with an ellipsis. `tabIndex={-1}` makes it a programmatic focus target (RouteFocus moves focus to the page h1 on route
 * changes).
 */
import type { TypeScaleStep } from '../contract/app-contract.generated.ts';
import type { HeadingProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import styles from './Heading.module.css';

const TAGS = { 1: 'h1', 2: 'h2', 3: 'h3', 4: 'h4', 5: 'h5', 6: 'h6' } as const;
const DEFAULT_SIZE: Readonly<Record<HeadingProps['level'], TypeScaleStep>> = {
  1: 'xl',
  2: 'xl',
  3: 'lg',
  4: 'md',
  5: 'md',
  6: 'sm',
};

export function Heading({ level, children, size, weight, truncate = false, id, tabIndex, ref }: HeadingProps) {
  const Tag = TAGS[level];
  return (
    <Tag
      ref={ref}
      id={id}
      tabIndex={tabIndex}
      className={cx(
        styles['heading'],
        styles[`size-${size ?? DEFAULT_SIZE[level]}`],
        weight !== undefined && styles[`weight-${weight}`],
        truncate && styles['truncate'],
      )}
    >
      {children}
    </Tag>
  );
}

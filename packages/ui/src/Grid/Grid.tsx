/** Grid — auto-filling columns no narrower than `minColumn` (brand layout sizes), token gaps/padding. */
import type { GridProps } from '../types.ts';
import { layoutClasses } from '../Layout/layout.ts';
import { LayoutElement } from '../Layout/LayoutElement.tsx';
import { cx } from '../lib/cx.ts';
import styles from './Grid.module.css';

export function Grid({ minColumn = 'md', ...props }: GridProps) {
  return <LayoutElement {...props} className={cx(styles['grid'], styles[minColumn], ...layoutClasses(props))} />;
}

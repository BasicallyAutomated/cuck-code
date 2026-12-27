/** Inline — horizontal flow (wraps with `wrap`), token gaps/padding, cross-axis centered by default. */
import type { InlineProps } from '../types.ts';
import { layoutClasses } from '../Layout/layout.ts';
import { LayoutElement } from '../Layout/LayoutElement.tsx';
import { cx } from '../lib/cx.ts';
import styles from './Inline.module.css';

export function Inline({ wrap = false, ...props }: InlineProps) {
  return (
    <LayoutElement
      {...props}
      className={cx(
        styles['inline'],
        wrap && styles['wrap'],
        props.align === undefined && styles['centered'],
        ...layoutClasses(props),
      )}
    />
  );
}

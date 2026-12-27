/**
 * FloatingArrow — the one arrow shape for every floating part (Tooltip, Popover). Passed as the `render`
 * element of a Base UI `*.Arrow` part, which positions it along the anchor axis (inline style through
 * CSSOM, CSP-safe) and sets `data-side`; this module places it on the popup edge and turns it to point at
 * the anchor. Internal to packages/ui/src.
 */
import type { HTMLAttributes, Ref } from 'react';
import { cx } from '../lib/cx.ts';
import styles from './FloatingArrow.module.css';

export interface FloatingArrowProps extends HTMLAttributes<HTMLDivElement> {
  readonly ref?: Ref<HTMLDivElement> | undefined;
  /** Matches the popup surface: `raised` (popovers) or `inverse` (tooltips). */
  readonly tone: 'raised' | 'inverse';
}

export function FloatingArrow({ ref, tone, className, ...rest }: FloatingArrowProps) {
  return (
    <div {...rest} ref={ref} className={cx(styles['arrow'], styles[tone], className)}>
      <svg
        viewBox="0 0 20 10"
        className={styles['shape']}
        data-ui="floating-arrow"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M0 10 L10 0 L20 10 Z" />
      </svg>
    </div>
  );
}

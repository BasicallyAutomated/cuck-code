/**
 * ColorSwatch — a chip painted with one colour token. The token NAME reaches CSS as `var(<name>)` through a custom
 * property (CSSOM, which the CSP permits), so the chip shows whatever that token resolves to where it sits: the
 * active brand, a tuned value, the scheme of an enclosing SchemeScope. Decorative: the text beside it names it.
 */
import type { CSSProperties } from 'react';
import type { ColorSwatchProps } from '../../types.ts';
import { cx } from '../../lib/cx.ts';
import styles from './ColorSwatch.module.css';

export function ColorSwatch({ token, size = 'md' }: ColorSwatchProps) {
  return (
    <span
      className={cx(styles['color-swatch'], styles[size])}
      data-ui="color-swatch"
      data-token={token}
      aria-hidden="true"
      style={{ '--_swatch': `var(${token})` } as CSSProperties}
    />
  );
}

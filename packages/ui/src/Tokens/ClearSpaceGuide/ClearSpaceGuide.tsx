/**
 * ClearSpaceGuide — the BrandMark at a size, inside its clear space: padding of a quarter of the mark's box on every
 * side, tinted and edged with a dashed line. A figure named by `label`; the mark inside is decorative.
 */
import type { ClearSpaceGuideProps } from '../../types.ts';
import { BrandMark } from '../../BrandMark/BrandMark.tsx';
import { cx } from '../../lib/cx.ts';
import styles from './ClearSpaceGuide.module.css';

export function ClearSpaceGuide({ label, size = 'md' }: ClearSpaceGuideProps) {
  return (
    <span
      className={cx(styles['clear-space-guide'], styles[size])}
      data-ui="clear-space-guide"
      role="img"
      aria-label={label}
    >
      <span className={styles['mark']}>
        <BrandMark size={size} decorative />
      </span>
    </span>
  );
}

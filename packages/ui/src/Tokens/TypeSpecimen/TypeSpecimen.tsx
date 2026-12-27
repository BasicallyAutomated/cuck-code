/** TypeSpecimen — sample text in one font role at one type step, the first line box tinted to show the line height. */
import type { TypeSpecimenProps } from '../../types.ts';
import { cx } from '../../lib/cx.ts';
import styles from './TypeSpecimen.module.css';

export function TypeSpecimen({ children, family, size = 'md', weight = 'regular', lines = true }: TypeSpecimenProps) {
  return (
    <p
      className={cx(
        styles['type-specimen'],
        styles[`family-${family}`],
        styles[`size-${size}`],
        styles[`weight-${weight}`],
        lines && styles['lines'],
      )}
      data-ui="type-specimen"
    >
      <span className={styles['text']}>{children}</span>
    </p>
  );
}

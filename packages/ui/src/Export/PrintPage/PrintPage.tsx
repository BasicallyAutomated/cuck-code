/**
 * PrintPage — the sheet of a print view: a labelled region holding the printable content. On screen it is a
 * raised column on the page background; in print the column fills the paper, without background or shadow, in the
 * light scheme whatever the theme (dark ink on white paper).
 */
import type { PrintPageProps } from '../../types.ts';
import styles from './PrintPage.module.css';

export function PrintPage({ label, children }: PrintPageProps) {
  return (
    <section aria-label={label} className={styles['page']} data-ui="print-page">
      {children}
    </section>
  );
}

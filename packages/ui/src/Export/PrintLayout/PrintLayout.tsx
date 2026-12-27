/**
 * PrintLayout — PrintToolbar over PrintPage, on the page background. The route that renders it (outside the shell)
 * puts it in its `main` landmark; in print only the page content is left.
 */
import type { PrintLayoutProps } from '../../types.ts';
import { PrintPage } from '../PrintPage/PrintPage.tsx';
import { PrintToolbar } from '../PrintToolbar/PrintToolbar.tsx';
import styles from './PrintLayout.module.css';

export function PrintLayout({ toolbar, label, children }: PrintLayoutProps) {
  return (
    <div className={styles['layout']} data-ui="print-layout">
      <PrintToolbar {...toolbar} />
      <div className={styles['main']}>
        <PrintPage label={label}>{children}</PrintPage>
      </div>
    </div>
  );
}

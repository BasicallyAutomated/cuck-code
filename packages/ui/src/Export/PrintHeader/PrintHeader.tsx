/** PrintHeader — the eyebrow, the title as the page's heading (h1 by default), and the meta facts in a wrapping row. */
import type { PrintHeaderProps } from '../../types.ts';
import styles from './PrintHeader.module.css';

export function PrintHeader({ eyebrow, title, meta = [], headingLevel = 1 }: PrintHeaderProps) {
  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  return (
    <header className={styles['header']} data-ui="print-header">
      {eyebrow === undefined ? null : <p className={styles['eyebrow']}>{eyebrow}</p>}
      <Heading className={styles['title']}>{title}</Heading>
      {meta.length === 0 ? null : (
        <ul className={styles['meta']}>
          {meta.map((fact) => (
            <li key={fact}>{fact}</li>
          ))}
        </ul>
      )}
    </header>
  );
}

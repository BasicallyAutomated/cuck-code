/**
 * ContrastList — checked colour pairs, one per row: "fg on bg" (role names, data) and its ContrastBadge. Each row
 * carries `data-fg` and `data-bg` (the role names) so tests can find a pair.
 */
import { t } from '../../adapters/strings.ts';
import type { ContrastListProps } from '../../types.ts';
import { ContrastBadge } from '../ContrastBadge/ContrastBadge.tsx';
import styles from './ContrastList.module.css';

export function ContrastList({ label, items }: ContrastListProps) {
  return (
    <ul className={styles['contrast-list']} data-ui="contrast-list" aria-label={label}>
      {items.map((item) => (
        <li key={item.id} className={styles['row']} data-fg={item.fg} data-bg={item.bg}>
          <span className={styles['pair']}>{t('ui.contrastList.pair', { fg: item.fg, bg: item.bg })}</span>
          <ContrastBadge ratio={item.ratio} min={item.min} />
        </li>
      ))}
    </ul>
  );
}

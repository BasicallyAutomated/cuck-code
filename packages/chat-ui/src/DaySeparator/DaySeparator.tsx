/**
 * DaySeparator — the day between messages, on a hairline (props and when to use it: ../../types.ts). A `separator`
 * named by its words (its children are presentational, so the words are read once).
 */
import type { DaySeparatorProps } from '@cuckcode/ui/internal/types.ts';
import { formatDay } from '@cuckcode/ui/internal/Chat/format.ts';
import styles from '../divider.module.css';

export function DaySeparator({ date, now }: DaySeparatorProps) {
  const label = formatDay(date, now);
  return (
    <div role="separator" aria-label={label} className={styles['divider']} data-ui="day-separator">
      <span className={styles['label']}>{label}</span>
    </div>
  );
}

/**
 * DiffStat — "+12 −3": the numbers in the diff's addition and deletion tones (with the signs, so colour never
 * carries it alone), read as words ("12 lines added, 3 removed"). Count hunks with `countDiffLines`.
 */
import { t } from '../../adapters/strings.ts';
import type { DiffStatProps } from '../../types.ts';
import { formatCount, pluralForm } from '../../lib/count.ts';
import { VisuallyHidden } from '../../VisuallyHidden/VisuallyHidden.tsx';
import styles from './DiffStat.module.css';

export function DiffStat({ added, removed }: DiffStatProps) {
  const words = `${t(`ui.code.diff.added.${pluralForm(added)}`, { count: formatCount(added) })}, ${t(
    `ui.code.diff.removed.${pluralForm(removed)}`,
    { count: formatCount(removed) },
  )}`;
  return (
    <span className={styles['diff-stat']} data-ui="diff-stat">
      <span className={styles['added']} aria-hidden="true">
        +{formatCount(added)}
      </span>
      <span className={styles['removed']} aria-hidden="true">
        −{formatCount(removed)}
      </span>
      <VisuallyHidden>{words}</VisuallyHidden>
    </span>
  );
}

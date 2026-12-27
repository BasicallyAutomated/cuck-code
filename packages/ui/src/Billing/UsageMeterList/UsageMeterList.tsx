/** UsageMeterList — UsageMeters as one named list: one column when narrow, two where there is room. */
import type { UsageMeterListProps } from '../../types.ts';
import { UsageMeter } from '../UsageMeter/UsageMeter.tsx';
import styles from './UsageMeterList.module.css';

export function UsageMeterList({ label, meters }: UsageMeterListProps) {
  return (
    <ul className={styles['usage-meter-list']} aria-label={label} data-ui="usage-meter-list">
      {meters.map(({ id, ...meter }) => (
        <li key={id} className={styles['item']}>
          <UsageMeter {...meter} />
        </li>
      ))}
    </ul>
  );
}

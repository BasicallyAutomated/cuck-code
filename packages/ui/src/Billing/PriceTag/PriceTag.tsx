/** PriceTag — an amount (Intl currency) large, "per month" / "per year" small after it, a note under it; or "Free". */
import { t } from '../../adapters/strings.ts';
import type { PriceTagProps } from '../../types.ts';
import { cx } from '../../lib/cx.ts';
import { formatMoney } from '../format.ts';
import styles from './PriceTag.module.css';

export function PriceTag({ value, per, note, size = 'lg' }: PriceTagProps) {
  return (
    <div className={cx(styles['price-tag'], styles[size])} data-ui="price-tag">
      <p className={styles['line']}>
        <span className={styles['amount']}>{value === null ? t('ui.priceTag.free') : formatMoney(value)}</span>
        {value === null || per === undefined ? null : (
          <span className={styles['per']}>{t(`ui.priceTag.per.${per}`)}</span>
        )}
      </p>
      {note === undefined ? null : <p className={styles['note']}>{note}</p>}
    </div>
  );
}

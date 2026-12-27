/**
 * MoneyText — an amount as text (Intl currency, every minor digit, tabular figures). `signed` writes the sign out and
 * gives money in the success ink; `converted` adds the display-only value in another currency ("≈ €43.10", read as
 * "about €43.10").
 */
import { t } from '../../adapters/strings.ts';
import type { MoneyTextProps } from '../../types.ts';
import { cx } from '../../lib/cx.ts';
import { VisuallyHidden } from '../../VisuallyHidden/VisuallyHidden.tsx';
import { formatAmount } from '../format.ts';
import styles from './MoneyText.module.css';

export function MoneyText({ value, variant = 'plain', converted, size = 'md', weight = 'medium' }: MoneyTextProps) {
  const signed = variant === 'signed';
  const direction = !signed || value.amountMinor === 0 ? 'none' : value.amountMinor > 0 ? 'in' : 'out';
  return (
    <span className={cx(styles['money-text'], styles[size], styles[weight])} data-ui="money-text">
      <span className={cx(styles['amount'], direction === 'in' && styles['in'])} data-direction={direction}>
        {formatAmount(value, { signed })}
      </span>
      {converted === undefined || converted.currency === value.currency ? null : (
        <span className={styles['converted']}>
          <span aria-hidden="true">{t('ui.finance.money.converted', { amount: formatAmount(converted) })}</span>
          <VisuallyHidden>{t('ui.finance.money.convertedSpoken', { amount: formatAmount(converted) })}</VisuallyHidden>
        </span>
      )}
    </span>
  );
}

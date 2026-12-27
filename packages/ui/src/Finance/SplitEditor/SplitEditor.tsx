/**
 * SplitEditor — a named group of parts (category, unsigned amount in the total's currency, note, Remove), Add a part,
 * and the amount left to assign in words. The parts take the total's sign; the caller sends them signed.
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { SplitDraft, SplitEditorProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { IconButton } from '../../IconButton/IconButton.tsx';
import { NumberField } from '../../NumberField/NumberField.tsx';
import { Select } from '../../Select/Select.tsx';
import { TextField } from '../../TextField/TextField.tsx';
import { cx } from '../../lib/cx.ts';
import { formatAmount, minorDigits, moneyToNumber, numberToMinor, splitRemainder } from '../format.ts';
import styles from './SplitEditor.module.css';

export function SplitEditor({
  label,
  total,
  categories,
  parts,
  onChange,
  newId,
  error,
  disabled = false,
}: SplitEditorProps) {
  const labelId = useId();
  const currency = total.currency;
  const remainder = splitRemainder(total.amountMinor, parts);
  const step = 1 / 10 ** minorDigits(currency);
  const update = (id: string, change: Partial<SplitDraft>) => {
    onChange(parts.map((part) => (part.id === id ? { ...part, ...change } : part)));
  };
  const first = categories[0]?.value ?? '';
  return (
    <div className={styles['split-editor']} data-ui="split-editor" role="group" aria-labelledby={labelId}>
      <span id={labelId} className={styles['legend']}>
        {label}
      </span>
      <ol className={styles['parts']}>
        {parts.map((part, index) => {
          const number = String(index + 1);
          return (
            <li key={part.id} className={styles['part']}>
              <span className={styles['category']}>
                <Select
                  label={t('ui.finance.split.category', { number })}
                  value={part.categoryId}
                  options={categories}
                  disabled={disabled}
                  onChange={(categoryId) => {
                    update(part.id, { categoryId });
                  }}
                />
              </span>
              <span className={styles['amount']}>
                <NumberField
                  label={t('ui.finance.split.amount', { number })}
                  value={part.amountMinor === null ? null : moneyToNumber({ amountMinor: part.amountMinor, currency })}
                  min={0}
                  step={step}
                  format={{ kind: 'currency', currency }}
                  disabled={disabled}
                  onChange={(value) => {
                    update(part.id, { amountMinor: value === null ? null : numberToMinor(value, currency) });
                  }}
                />
              </span>
              <span className={styles['note']}>
                <TextField
                  label={t('ui.finance.split.note', { number })}
                  value={part.note}
                  disabled={disabled}
                  onChange={(note) => {
                    update(part.id, { note });
                  }}
                />
              </span>
              <span className={styles['remove']}>
                <IconButton
                  icon="trash"
                  variant="ghost"
                  label={t('ui.finance.split.remove', { number })}
                  disabled={disabled || parts.length <= 2}
                  onClick={() => {
                    onChange(parts.filter((each) => each.id !== part.id));
                  }}
                />
              </span>
            </li>
          );
        })}
      </ol>
      <div className={styles['footer']}>
        <Button
          variant="secondary"
          size="sm"
          icon="plus"
          disabled={disabled}
          onClick={() => {
            onChange([...parts, { id: newId(), categoryId: first, amountMinor: Math.max(0, remainder), note: '' }]);
          }}
        >
          {t('ui.finance.split.add')}
        </Button>
        <span
          className={cx(styles['remainder'], remainder !== 0 && styles['open'])}
          role="status"
          data-remainder={remainder === 0 ? 'none' : remainder > 0 ? 'left' : 'over'}
        >
          <Icon name={remainder === 0 ? 'success' : 'warning'} size="sm" />
          {remainder === 0
            ? t('ui.finance.split.balanced')
            : remainder > 0
              ? t('ui.finance.split.left', { amount: formatAmount({ amountMinor: remainder, currency }) })
              : t('ui.finance.split.over', { amount: formatAmount({ amountMinor: -remainder, currency }) })}
        </span>
      </div>
      {error === undefined ? null : (
        <p className={styles['error']} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

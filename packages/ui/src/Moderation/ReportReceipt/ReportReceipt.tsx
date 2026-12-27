/**
 * ReportReceipt — a report's confirmation: a success IconTile, the title, a description, what happens next (an
 * ordered list) and the actions.
 */
import type { ReportReceiptProps } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { IconTile } from '../../IconTile/IconTile.tsx';
import { Text } from '../../Text/Text.tsx';
import styles from './ReportReceipt.module.css';

export function ReportReceipt({ title, description, steps = [], actions = [] }: ReportReceiptProps) {
  return (
    <div className={styles['receipt']} data-ui="report-receipt">
      <IconTile icon="success" tone="success" />
      <div className={styles['text']}>
        <Text weight="semibold">{title}</Text>
        {description === undefined ? null : <Text size="sm">{description}</Text>}
        {steps.length === 0 ? null : (
          <ol className={styles['steps']}>
            {steps.map((step) => (
              <li key={step}>
                <Text size="sm" tone="muted">
                  {step}
                </Text>
              </li>
            ))}
          </ol>
        )}
        {actions.length === 0 ? null : <ActionBar label={title} actions={actions} />}
      </div>
    </div>
  );
}

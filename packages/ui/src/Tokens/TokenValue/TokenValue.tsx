/** TokenValue — a design value in monospace (wrapping anywhere), an optional caption before it, and a CopyButton. */
import { t } from '../../adapters/strings.ts';
import type { TokenValueProps } from '../../types.ts';
import { CopyButton } from '../../CopyButton/CopyButton.tsx';
import styles from './TokenValue.module.css';

export function TokenValue({ value, label, copy = true }: TokenValueProps) {
  return (
    <span className={styles['token-value']} data-ui="token-value">
      {label === undefined ? null : <span className={styles['label']}>{label}</span>}
      <code className={styles['value']}>{value}</code>
      {copy ? <CopyButton value={value} label={t('ui.tokenValue.copy', { value })} /> : null}
    </span>
  );
}

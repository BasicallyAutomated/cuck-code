/**
 * RecoveryCodeGrid — an ordered list named by `label`: each code in mono, its number before it (the list's own
 * numbering), two columns where there is room. A used code is struck through and its item says "(used)" in words.
 */
import { t } from '../../adapters/strings.ts';
import type { RecoveryCodeGridProps } from '../../types.ts';
import hidden from '../../primitives/visually-hidden.module.css';
import styles from './RecoveryCodeGrid.module.css';

export function RecoveryCodeGrid({ label, codes, used = [] }: RecoveryCodeGridProps) {
  const spent = new Set(used);
  return (
    <ol className={styles['recovery-code-grid']} data-ui="recovery-code-grid" aria-label={label}>
      {codes.map((code) => {
        const isUsed = spent.has(code);
        return (
          <li key={code} className={styles['code']} data-used={isUsed}>
            {isUsed ? (
              <>
                <s aria-hidden="true">{code}</s>
                <span className={styles['used']} aria-hidden="true">
                  {t('ui.recoveryCodes.usedShort')}
                </span>
                <span className={hidden['visually-hidden']}>{t('ui.recoveryCodes.used', { code })}</span>
              </>
            ) : (
              code
            )}
          </li>
        );
      })}
    </ol>
  );
}

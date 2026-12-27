/**
 * CopyField — a read-only field holding a value, and Copy (the library's copy behaviour:
 * ../lib/use-copy-feedback.ts), which says "Copied" for a moment and announces the outcome (CopyFieldProps). The
 * field selects its text on focus, for copying by hand.
 */
import { t } from '../adapters/strings.ts';
import type { CopyFieldProps } from '../types.ts';
import { Button } from '../Button/Button.tsx';
import { FieldBase, FieldInput } from '../primitives/FieldBase.tsx';
import { useCopyFeedback } from '../lib/use-copy-feedback.ts';
import styles from './CopyField.module.css';

export function CopyField({ label, value, hideLabel = false, description, copyLabel, copiedMessage }: CopyFieldProps) {
  const { state, copy } = useCopyFeedback(copiedMessage === undefined ? {} : { copied: copiedMessage });
  return (
    <div className={styles['copy-field']} data-ui="copy-field">
      <div className={styles['field']}>
        <FieldBase data-ui="copy-field-input" label={label} hideLabel={hideLabel} description={description}>
          {(control) => (
            <FieldInput
              {...control}
              value={value}
              readOnly
              className={styles['input']}
              onFocus={(event) => {
                event.currentTarget.select();
              }}
            />
          )}
        </FieldBase>
      </div>
      <Button
        icon={state === 'copied' ? 'check' : 'copy'}
        onClick={() => {
          copy(value);
        }}
      >
        {state === 'copied'
          ? t('ui.copy.copied')
          : state === 'failed'
            ? t('ui.copy.failedShort')
            : (copyLabel ?? t('ui.copy.copy'))}
      </Button>
    </div>
  );
}

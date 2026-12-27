/**
 * SecretKeyField — a labelled group: the secret in mono, grouped (`groupSize`) for reading and typing, then Copy (the
 * library's copy behaviour: the raw value, announced). The value is selectable text, so it can also be copied by
 * hand. No Show / Hide: like CopyField and SecretReveal, a secret on screen is shown (the screen is the user's).
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { SecretKeyFieldProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { Text } from '../../Text/Text.tsx';
import { useCopyFeedback } from '../../lib/use-copy-feedback.ts';
import { DEFAULT_GROUP, groupSecret } from './group.ts';
import styles from './SecretKeyField.module.css';

export function SecretKeyField({
  label,
  value,
  description,
  groupSize = DEFAULT_GROUP,
  copiedMessage,
}: SecretKeyFieldProps) {
  const id = useId();
  const { state, copy } = useCopyFeedback(copiedMessage === undefined ? {} : { copied: copiedMessage });
  const labelId = `${id}-label`;
  const descriptionId = `${id}-description`;
  return (
    <div
      className={styles['secret-key-field']}
      data-ui="secret-key-field"
      role="group"
      aria-labelledby={labelId}
      {...(description === undefined ? {} : { 'aria-describedby': descriptionId })}
    >
      <Text as="span" size="sm" weight="medium" id={labelId}>
        {label}
      </Text>
      <div className={styles['row']}>
        <span className={styles['value']}>{groupSecret(value, groupSize)}</span>
        <span className={styles['actions']}>
          <Button
            size="sm"
            icon={state === 'copied' ? 'check' : 'copy'}
            onClick={() => {
              copy(value);
            }}
          >
            {state === 'copied'
              ? t('ui.copy.copied')
              : state === 'failed'
                ? t('ui.copy.failedShort')
                : t('ui.secretKeyField.copy')}
          </Button>
        </span>
      </div>
      {description === undefined ? null : (
        <Text as="span" size="sm" tone="muted" id={descriptionId}>
          {description}
        </Text>
      )}
    </div>
  );
}

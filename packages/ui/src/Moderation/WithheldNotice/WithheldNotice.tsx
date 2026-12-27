/**
 * WithheldNotice — the quiet note in place of content that was not sent: the safety icon, the title, a line of help
 * and the actions. A `group` named by its title, so its actions read in context.
 */
import { useId } from 'react';
import type { WithheldNoticeProps } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { Text } from '../../Text/Text.tsx';
import styles from './WithheldNotice.module.css';

export function WithheldNotice({ title, description, actions = [] }: WithheldNoticeProps) {
  const titleId = useId();
  return (
    <div className={styles['withheld']} data-ui="withheld-notice" role="group" aria-labelledby={titleId}>
      <span className={styles['icon']}>
        <Icon name="safety" />
      </span>
      <div className={styles['text']}>
        <Text weight="semibold" id={titleId}>
          {title}
        </Text>
        {description === undefined ? null : (
          <Text size="sm" tone="muted">
            {description}
          </Text>
        )}
        {actions.length === 0 ? null : <ActionBar actions={actions} />}
      </div>
    </div>
  );
}

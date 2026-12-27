/**
 * BlockedNotice — a message from a blocked person, collapsed: the block icon, the quiet line, and a lazy Disclosure
 * (Show / Hide) that mounts the message the first time it opens.
 */
import { t } from '../../adapters/strings.ts';
import type { BlockedNoticeProps } from '../../types.ts';
import { Disclosure } from '../../Disclosure/Disclosure.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { Text } from '../../Text/Text.tsx';
import styles from './BlockedNotice.module.css';

export function BlockedNotice({ label, showLabel, hideLabel, children, defaultShown = false }: BlockedNoticeProps) {
  return (
    <div className={styles['blocked']} data-ui="blocked-notice">
      <span className={styles['line']}>
        <span className={styles['icon']}>
          <Icon name="block" size="sm" />
        </span>
        <Text size="sm" tone="muted">
          {label ?? t('ui.blocked.label')}
        </Text>
      </span>
      <Disclosure
        showLabel={showLabel ?? t('ui.blocked.show')}
        hideLabel={hideLabel ?? t('ui.blocked.hide')}
        defaultOpen={defaultShown}
        lazy
      >
        {children}
      </Disclosure>
    </div>
  );
}

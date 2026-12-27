/**
 * CaseContext — the messages around a reported one, oldest first, as an ordered list: per message a small avatar,
 * the author, the time and the text (plain, its line breaks kept); the reported one on a tinted edge with a
 * "Reported" badge.
 */
import { t } from '../../adapters/strings.ts';
import type { CaseContextProps } from '../../types.ts';
import { Avatar } from '../../Avatar/Avatar.tsx';
import { Badge } from '../../Badge/Badge.tsx';
import { formatMessageTime } from '../../Chat/format.ts';
import { cx } from '../../lib/cx.ts';
import { Text } from '../../Text/Text.tsx';
import styles from './CaseContext.module.css';

export function CaseContext({ label, messages, empty }: CaseContextProps) {
  if (messages.length === 0) {
    return (
      <div data-ui="case-context">
        <Text size="sm" tone="muted">
          {empty ?? t('ui.moderation.case.contextEmpty')}
        </Text>
      </div>
    );
  }
  return (
    <ol className={styles['context']} data-ui="case-context" aria-label={label}>
      {messages.map((message) => (
        <li key={message.id} className={cx(styles['message'], message.reported && styles['reported'])}>
          <Avatar label={t('ui.chat.person', { name: message.author })} initials={message.initials} size="sm" />
          <div className={styles['body']}>
            <span className={styles['head']}>
              <Text size="sm" weight="semibold">
                {message.author}
              </Text>
              <Text as="time" size="xs" tone="muted" dateTime={message.at}>
                {formatMessageTime(message.at)}
              </Text>
              {message.reported ? <Badge tone="danger">{t('ui.moderation.case.reportedBadge')}</Badge> : null}
            </span>
            <Text size="sm" preserveLines>
              {message.text}
            </Text>
          </div>
        </li>
      ))}
    </ol>
  );
}

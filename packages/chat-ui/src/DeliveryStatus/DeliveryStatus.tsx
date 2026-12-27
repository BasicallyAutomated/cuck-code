/**
 * DeliveryStatus — where the user's own message is, in an icon and a word (props and when to use it:
 * ../../types.ts). `read` adds the readers' avatars (decorative: "Read by Robin and Sam" is said in words for
 * assistive technology); `failed` adds Retry. The word always carries the state; the icon and the danger tone only
 * echo it.
 */
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { DeliveryState, DeliveryStatusProps, IconName } from '@cuckcode/ui/internal/types.ts';
import { Avatar } from '@cuckcode/ui/internal/Avatar/Avatar.tsx';
import { Button } from '@cuckcode/ui/internal/Button/Button.tsx';
import { Icon } from '@cuckcode/ui/internal/Icon/Icon.tsx';
import { cx } from '@cuckcode/ui/internal/lib/cx.ts';
import hidden from '@cuckcode/ui/internal/primitives/visually-hidden.module.css';
import { formatCount, formatNames } from '@cuckcode/ui/internal/Chat/format.ts';
import { initialsOf } from '@cuckcode/ui/internal/Chat/person.ts';
import styles from './DeliveryStatus.module.css';

const ICONS: Readonly<Record<DeliveryState, IconName>> = {
  sending: 'clock',
  sent: 'check',
  delivered: 'checkDouble',
  read: 'checkDouble',
  failed: 'error',
};

/** Readers drawn as avatars; the rest are a "+N". */
const MAX_AVATARS = 3;

export function DeliveryStatus({ status, readBy = [], onRetry }: DeliveryStatusProps) {
  const t = useCopy();
  const words = t(`ui.chat.delivery.${status}`);
  const readers = status === 'read' ? readBy : [];
  const shown = readers.slice(0, MAX_AVATARS);
  const more = readers.length - shown.length;
  return (
    <span className={cx(styles['status'], styles[status])} data-ui="delivery-status">
      <Icon name={ICONS[status]} size="sm" />
      <span>{words}</span>
      {readers.length > 0 ? (
        <>
          <span className={styles['readers']} aria-hidden="true">
            {shown.map((person) => (
              <Avatar
                key={person.id}
                label={t('ui.chat.person', { name: person.name })}
                initials={person.initials ?? initialsOf(person.name)}
                size="sm"
                {...(person.avatarSrc === undefined ? {} : { src: person.avatarSrc })}
              />
            ))}
            {more > 0 ? (
              <span className={styles['more']}>{t('ui.chat.delivery.more', { count: formatCount(more) })}</span>
            ) : null}
          </span>
          <span className={hidden['visually-hidden']}>
            {t('ui.chat.delivery.readBy', { people: formatNames(readers.map((person) => person.name)) })}
          </span>
        </>
      ) : null}
      {status === 'failed' && onRetry !== undefined ? (
        <Button size="sm" variant="secondary" icon="regenerate" onClick={onRetry}>
          {t('ui.chat.delivery.retry')}
        </Button>
      ) : null}
    </span>
  );
}

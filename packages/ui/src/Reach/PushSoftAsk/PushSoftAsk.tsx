/** PushSoftAsk — the soft ask for push notifications: a SoftAsk with the bell and the library's words (PushSoftAskProps). */
import { t } from '../../adapters/strings.ts';
import type { PushSoftAskProps } from '../../types.ts';
import { SoftAsk } from '../SoftAsk/SoftAsk.tsx';

export function PushSoftAsk({
  onAccept,
  onDismiss,
  pending = false,
  blocked = false,
  title,
  description,
  headingLevel = 3,
}: PushSoftAskProps) {
  return (
    <SoftAsk
      icon="notifications"
      title={title ?? t('ui.reach.pushSoftAsk.title')}
      description={description ?? t('ui.reach.pushSoftAsk.description')}
      benefits={[
        t('ui.reach.pushSoftAsk.benefits.mentions'),
        t('ui.reach.pushSoftAsk.benefits.control'),
        t('ui.reach.pushSoftAsk.benefits.off'),
      ]}
      note={t('ui.reach.pushSoftAsk.note')}
      acceptLabel={t('ui.reach.pushSoftAsk.accept')}
      dismissLabel={t('ui.reach.pushSoftAsk.dismiss')}
      onAccept={onAccept}
      onDismiss={onDismiss}
      pending={pending}
      {...(blocked ? { blocked: t('ui.reach.pushSoftAsk.blocked') } : {})}
      headingLevel={headingLevel}
    />
  );
}

/**
 * IncomingCall — a call ringing (props and when to use it: ../../types.ts): a Modal with the confirmation's dismiss
 * policy, an alert dialog (no backdrop dismissal, no Close), titled "Incoming video call" / "Incoming audio call", with the
 * CallerIdentity (large) as its content and Decline (danger), "Accept without video" and Accept (primary) in the
 * footer. Focus starts on Accept; Escape declines.
 */
import { useRef } from 'react';
import { t } from '../../adapters/strings.ts';
import { Button } from '../../Button/Button.tsx';
import { ModalView } from '../../Modal/ModalView.tsx';
import { CONFIRM_DISMISS } from '../../Overlay/dismiss.ts';
import type { IncomingCallProps } from '../../types.ts';
import { CallerIdentity } from '../CallerIdentity/CallerIdentity.tsx';
import styles from './IncomingCall.module.css';

export function IncomingCall({ open, title, people, media, onAccept, onDecline, onAcceptAudio }: IncomingCallProps) {
  const accept = useRef<HTMLButtonElement>(null);
  return (
    <ModalView
      open={open}
      onOpenChange={(next) => {
        if (!next) onDecline();
      }}
      title={media === 'video' ? t('ui.call.incomingVideo') : t('ui.call.incomingAudio')}
      size="sm"
      dismiss={CONFIRM_DISMISS}
      initialFocus={accept}
      data-ui="incoming-call"
      footer={
        <div className={styles['actions']}>
          <Button variant="danger" icon="callEnd" onClick={onDecline}>
            {t('ui.call.decline')}
          </Button>
          {media === 'video' && onAcceptAudio !== undefined ? (
            <Button variant="secondary" icon="phone" onClick={onAcceptAudio}>
              {t('ui.call.acceptAudio')}
            </Button>
          ) : null}
          <Button ref={accept} variant="primary" icon={media === 'video' ? 'video' : 'phone'} onClick={onAccept}>
            {t('ui.call.accept')}
          </Button>
        </div>
      }
    >
      <div className={styles['caller']}>
        <CallerIdentity title={title} people={people} size="lg" />
      </div>
    </ModalView>
  );
}

/**
 * Calls' entry points in a conversation (capability `media.calls`, messenger mode): the header's two Call buttons
 * (audio, video: direct and group conversations, where the platform can capture), and `start` for a call log's "Call
 * back". Read in this one place, so the switch folds calls out of the conversation view.
 */
import { useCallback, useEffect, type ReactNode } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { CallMedia, ConversationKind, Id } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { t } from '../../../copy/index.ts';
import { IconButton } from '@cuckcode/ui';
import { getCallController } from './call-controller.ts';

/** The conversations calls are offered in (a channel is too many people to ring). */
const CALLABLE: ReadonlySet<ConversationKind> = new Set(['direct', 'group']);

export interface CallEntry {
  /** Starts a call in the conversation; absent where calls are not offered. */
  readonly start?: (media: CallMedia) => void;
  /** The header's Call buttons (null: none). */
  readonly buttons: ReactNode;
}

export function useCalls(
  conversationId: Id,
  kind: ConversationKind | undefined,
  enabled: boolean = CAPABILITIES.messaging.enabled && CAPABILITIES.media.calls,
): CallEntry {
  const services = useServices();
  const controller = enabled ? getCallController(services) : null;
  // Stable: the timeline's row actions hold it.
  const start = useCallback(
    (media: CallMedia): void => {
      void controller?.start(conversationId, media);
    },
    [controller, conversationId],
  );
  // An incoming call rings even before the call layer has loaded (the layer shows it once it has).
  useEffect(() => controller?.listen(), [controller]);
  if (controller === null || kind === undefined || !CALLABLE.has(kind)) return { buttons: null };
  return {
    start,
    buttons: (
      <>
        <IconButton
          icon="phone"
          label={t('chat.calls.audio')}
          onClick={() => {
            start('audio');
          }}
        />
        <IconButton
          icon="video"
          label={t('chat.calls.video')}
          onClick={() => {
            start('video');
          }}
        />
      </>
    ),
  };
}

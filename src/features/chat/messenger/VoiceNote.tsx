/**
 * A voice message in a messenger row (capability `messaging.voiceNotes`): the library's AudioPlayer over a blob: URL
 * (CSP `media-src` allows self and blob: only). The user's own recordings play from the recording itself; anyone
 * else's is downloaded once per session (`fetchAudio`) when its row mounts, with the waveform and length the server
 * sent drawn meanwhile.
 */
import { useQuery } from '@tanstack/react-query';
import type { Attachment } from '../../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import { Inline, Spinner, Text } from '@cuckcode/ui';
import { AudioPlayer } from '@cuckcode/chat-ui';
import { useChatRuntime } from '../state/hooks.ts';
import styles from './messenger.module.css';

export interface VoiceNoteProps {
  readonly attachment: Attachment;
  /** Names the player ("Voice message from Sam"). */
  readonly label: CopyText;
}

const SECOND = 1000;

export function VoiceNote({ attachment, label }: VoiceNoteProps) {
  const t = useCopy();
  const { messenger } = useChatRuntime();
  const audio = useQuery({
    queryKey: ['chat', 'audio', attachment.id],
    queryFn: () => {
      if (!messenger) throw new Error('voice messages need messenger mode');
      return messenger.audioUrl(attachment.id);
    },
    enabled: messenger !== null,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  const duration = attachment.durationMs === undefined ? undefined : attachment.durationMs / SECOND;
  if (audio.data !== undefined) {
    return (
      <div className={styles['voice']}>
        <AudioPlayer
          src={audio.data}
          label={label}
          {...(duration === undefined ? {} : { duration })}
          {...(attachment.waveform === undefined ? {} : { peaks: attachment.waveform })}
        />
      </div>
    );
  }
  return (
    <div className={styles['voice']}>
      {audio.isError ? (
        <Text size="sm" tone="muted">
          {t('chat.messenger.voice.failed')}
        </Text>
      ) : (
        <Inline gap="2" align="center">
          <Spinner size="sm" label={t('chat.messenger.voice.loading')} />
          <Text size="sm" tone="muted">
            {label}
          </Text>
        </Inline>
      )}
    </div>
  );
}

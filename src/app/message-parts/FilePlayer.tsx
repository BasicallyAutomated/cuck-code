/**
 * An audio or video file in a message (capability `media.videoPlayback`), played in place from a blob: URL
 * (`fetchAttachmentMedia`), a video with its captions when the server has them (`fetchCaptions`). While it loads, a
 * spinner names it; if it cannot play, the caller's file card stays the way to open it.
 */
import type { Attachment } from '../../api/contract/index.ts';
import { useBlobUrl } from '../media/blob-urls.ts';
import { useServices } from '../services.ts';
import { LOCALE, t } from '../../copy/index.ts';
import { Inline, Spinner, Text, VideoPlayer } from '@cuckcode/ui';
import { AudioPlayer } from '@cuckcode/chat-ui';

const MEDIA_KEY = ['chat', 'media-file'] as const;
const CAPTIONS_KEY = ['chat', 'media-captions'] as const;

const SECOND = 1000;

export function FilePlayer({ attachment }: { readonly attachment: Attachment }) {
  const { api } = useServices();
  const media = useBlobUrl(MEDIA_KEY, attachment.id, (id, options) => api.fetchAttachmentMedia(id, options));
  const captions = useBlobUrl(CAPTIONS_KEY, attachment.hasCaptions === true ? attachment.id : null, (id, options) =>
    api.fetchCaptions(id, options),
  );
  const video = attachment.mimeType.startsWith('video/');
  const duration = attachment.durationMs === undefined ? {} : { duration: attachment.durationMs / SECOND };
  if (media.url === undefined) {
    return media.failed ? (
      <Text size="sm" tone="muted">
        {t('media.player.failed', { name: attachment.name })}
      </Text>
    ) : (
      <Inline gap="2" align="center">
        <Spinner size="sm" label={t('media.player.loading', { name: attachment.name })} />
      </Inline>
    );
  }
  if (!video) {
    return (
      <AudioPlayer
        src={media.url}
        label={t('media.player.audio', { name: attachment.name })}
        {...duration}
        {...(attachment.waveform === undefined ? {} : { peaks: attachment.waveform })}
        {...(captions.url === undefined ? {} : { captions: captions.url })}
      />
    );
  }
  return (
    <VideoPlayer
      src={media.url}
      label={t('media.player.video', { name: attachment.name })}
      {...duration}
      {...(attachment.width === undefined || attachment.height === undefined
        ? {}
        : { width: attachment.width, height: attachment.height })}
      {...(captions.url === undefined
        ? {}
        : { captions: [{ src: captions.url, language: LOCALE, label: t('media.player.captions') }] })}
    />
  );
}

/**
 * The files a message carries, the same on every chat (a messenger message's, and the person's words on the one chat:
 * one chat 17d): AttachmentTiles (images open in a Lightbox), and audio and video played in place (`media.videoPlayback`).
 * The subscriptions they need (attachment previews) are theirs, so a row without files keeps its single subscription.
 */
import { useQueries } from '@tanstack/react-query';
import { useState } from 'react';
import type { Attachment } from '../../api/contract/index.ts';
import { useServices } from '../services.ts';
import { AttachmentTile, Lightbox, type AttachmentItem, type LightboxImage } from '@cuckcode/ui';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { FilePlayer } from './FilePlayer.tsx';

/** Audio and video files play in place (`media.videoPlayback`); the rest open as files. */
const isPlayable = (attachment: Attachment): boolean =>
  attachment.mimeType.startsWith('video/') || attachment.mimeType.startsWith('audio/');

/** One object URL per fetched picture (a few per conversation; kept for the session like the avatar's). */
const objectUrls = new WeakMap<Blob, string>();

function objectUrlFor(blob: Blob): string {
  let url = objectUrls.get(blob);
  if (url === undefined) {
    url = URL.createObjectURL(blob);
    objectUrls.set(blob, url);
  }
  return url;
}

const isImage = (attachment: Attachment): boolean => attachment.mimeType.startsWith('image/');

/**
 * The files a message carries. Pictures load through the media proxy (`ApiClient.fetchImage`, cached per URL) and
 * open in the Lightbox; other files open through the platform's external-link policy.
 */
export function MessageFiles({ files: all }: { readonly files: readonly Attachment[] }) {
  // Audio and video play in place (capability `media.videoPlayback`); everything else is a file tile.
  const playable = CAPABILITIES.media.videoPlayback ? all.filter(isPlayable) : [];
  const files = playable.length === 0 ? all : all.filter((file) => !isPlayable(file));
  const { api, platform } = useServices();
  const [viewer, setViewer] = useState<number | null>(null);
  const images = files.filter(isImage);
  const previews = useQueries({
    queries: images.map((file) => ({
      queryKey: ['chat', 'media', file.url] as const,
      queryFn: ({ signal }: { readonly signal: AbortSignal }) => api.fetchImage(file.url ?? '', { signal }),
      enabled: file.url !== null,
      staleTime: Number.POSITIVE_INFINITY,
      retry: false,
    })),
  });
  const previewOf = new Map<string, string>();
  images.forEach((file, index) => {
    const blob = previews[index]?.data;
    if (blob !== undefined) previewOf.set(file.id, objectUrlFor(blob));
  });
  const items: AttachmentItem[] = files.map((file) => {
    const previewSrc = previewOf.get(file.id);
    return {
      id: file.id,
      file: {
        name: file.name,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        ...(file.width === undefined ? {} : { width: file.width }),
        ...(file.height === undefined ? {} : { height: file.height }),
      },
      ...(previewSrc === undefined ? {} : { previewSrc }),
    };
  });
  const gallery: LightboxImage[] = images.flatMap((file) => {
    const src = previewOf.get(file.id);
    return src === undefined ? [] : [{ id: file.id, src, alt: file.name, caption: file.name }];
  });
  const open = (id: string): void => {
    const file = files.find((candidate) => candidate.id === id);
    if (!file) return;
    if (isImage(file)) {
      const at = gallery.findIndex((image) => image.id === id);
      if (at >= 0) setViewer(at);
      return;
    }
    if (file.url !== null) void platform.openExternal(file.url);
  };
  return (
    <>
      {playable.map((file) => (
        <FilePlayer key={file.id} attachment={file} />
      ))}
      {items.length > 0 ? <AttachmentTile attachments={items} onOpen={open} /> : null}
      {gallery.length > 0 ? (
        <Lightbox
          open={viewer !== null}
          onOpenChange={(next) => {
            if (!next) setViewer(null);
          }}
          images={gallery}
          index={viewer ?? 0}
          onIndexChange={setViewer}
        />
      ) : null}
    </>
  );
}

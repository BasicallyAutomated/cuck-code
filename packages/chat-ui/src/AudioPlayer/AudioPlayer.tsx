/**
 * AudioPlayer — a voice message or audio file (props and when to use it: ../../types.ts): a group named by `label`,
 * a pill on the sunken surface holding the shared MediaTransport (Play/Pause, the position slider or waveform, the
 * time, the speed). The `<audio>` element has no controls of its own and is not in the accessibility tree; the
 * player owns its state (packages/ui/src/Media/use-media-element.ts, shared with VideoPlayer).
 */
import { useRef } from 'react';
import type { AudioPlayerProps } from '@cuckcode/ui/internal/types.ts';
import { MediaTransport } from '@cuckcode/ui/internal/Media/MediaTransport/MediaTransport.tsx';
import { useMediaElement } from '@cuckcode/ui/internal/Media/use-media-element.ts';
import styles from './AudioPlayer.module.css';

export function AudioPlayer({ src, label, duration, peaks, captions }: AudioPlayerProps) {
  const audio = useRef<HTMLAudioElement>(null);
  const media = useMediaElement(audio, duration);
  return (
    <div role="group" aria-label={label} className={styles['player']} data-ui="audio-player">
      <audio ref={audio} src={src} preload="metadata" {...media.events}>
        {/* A transcript as WebVTT, when the app has one (a voice message's speech to text). */}
        <track kind="captions" {...(captions === undefined ? {} : { src: captions })} />
      </audio>
      <MediaTransport {...media.transport} {...(peaks === undefined ? {} : { peaks })} />
    </div>
  );
}

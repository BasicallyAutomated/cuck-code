/**
 * VideoPlayer — a video to watch in place (props and when to use it: ../../types.ts): a group named by `label` with
 * the `<video>` (no native controls, out of the accessibility tree) and a bar with the shared MediaTransport, then a
 * Captions toggle (with `captions`; it shows or hides the first track through its `mode`) and Full screen (the
 * whole player, so the bar stays). State lives in use-media-element.ts, shared with AudioPlayer.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { t } from '../../adapters/strings.ts';
import { IconButton } from '../../IconButton/IconButton.tsx';
import type { VideoPlayerProps } from '../../types.ts';
import { MediaTransport } from '../MediaTransport/MediaTransport.tsx';
import { useMediaElement } from '../use-media-element.ts';
import styles from './VideoPlayer.module.css';

/** Shows the first captions track (or none): the toggle's whole effect. */
function showCaptionsOf(element: HTMLVideoElement, on: boolean): void {
  const tracks = element.textTracks;
  for (let index = 0; index < tracks.length; index += 1) {
    const track = tracks[index];
    if (track !== undefined) track.mode = on && index === 0 ? 'showing' : 'hidden';
  }
}

export function VideoPlayer({
  src,
  label,
  poster,
  duration,
  width,
  height,
  captions,
  captionsOn = true,
}: VideoPlayerProps) {
  const video = useRef<HTMLVideoElement>(null);
  const media = useMediaElement(video, duration);
  const frame = useRef<HTMLDivElement>(null);
  const [showCaptions, setShowCaptions] = useState(captionsOn);
  const [fullscreen, setFullscreen] = useState(false);
  const [first, ...others] = captions ?? [];
  const hasCaptions = first !== undefined;

  useEffect(() => {
    if (video.current !== null) showCaptionsOf(video.current, showCaptions);
  }, [showCaptions, captions]);

  useEffect(() => {
    const onChange = (): void => {
      setFullscreen(document.fullscreenElement !== null && document.fullscreenElement === frame.current);
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
    };
  }, []);

  const canFullscreen = typeof document !== 'undefined' && document.fullscreenEnabled;
  const aspect = width !== undefined && height !== undefined && height > 0 ? width / height : undefined;

  return (
    <div
      ref={frame}
      role="group"
      aria-label={label}
      className={styles['player']}
      data-ui="video-player"
      data-fullscreen={fullscreen ? 'true' : undefined}
    >
      <video
        ref={video}
        className={styles['video']}
        src={src}
        preload="metadata"
        playsInline
        aria-hidden="true"
        {...(poster === undefined ? {} : { poster })}
        {...(aspect === undefined ? {} : { style: { '--_aspect': String(aspect) } as CSSProperties })}
        {...media.events}
      >
        {/* The first track (or an empty one: the element always has its captions slot), then the others. */}
        <track
          kind="captions"
          {...(first === undefined
            ? {}
            : { src: first.src, srcLang: first.language, label: first.label, default: captionsOn })}
        />
        {others.map((track) => (
          <track key={track.src} kind="captions" src={track.src} srcLang={track.language} label={track.label} />
        ))}
      </video>
      <div className={styles['bar']}>
        <MediaTransport
          {...media.transport}
          extra={
            <>
              {hasCaptions ? (
                <IconButton
                  icon={showCaptions ? 'captions' : 'captionsOff'}
                  label={showCaptions ? t('ui.video.captionsOff') : t('ui.video.captionsOn')}
                  pressed={showCaptions}
                  variant="ghost"
                  onClick={() => {
                    setShowCaptions(!showCaptions);
                  }}
                />
              ) : null}
              {canFullscreen ? (
                <IconButton
                  icon={fullscreen ? 'minimize' : 'maximize'}
                  label={fullscreen ? t('ui.video.exitFullscreen') : t('ui.video.fullscreen')}
                  variant="ghost"
                  onClick={() => {
                    if (fullscreen) void document.exitFullscreen().catch(() => undefined);
                    else void frame.current?.requestFullscreen().catch(() => undefined);
                  }}
                />
              ) : null}
            </>
          }
        />
      </div>
    </div>
  );
}

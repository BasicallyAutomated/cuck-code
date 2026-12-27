/**
 * MediaStreamView — a live MediaStream in a box (props and when to use it: ../../types.ts). A `<video>` with the
 * stream as its `srcObject` (set in an effect: React has no prop for it), autoplaying inline, muted unless
 * `audible`, without controls and out of the accessibility tree (the tile around it is named).
 */
import { useEffect, useRef } from 'react';
import { cx } from '../../lib/cx.ts';
import type { MediaStreamViewProps } from '../../types.ts';
import styles from './MediaStreamView.module.css';

export function MediaStreamView({ stream, fit = 'cover', mirrored = false, audible = false }: MediaStreamViewProps) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = video.current;
    if (element === null) return;
    if (element.srcObject !== stream) element.srcObject = stream;
    if (stream !== null) {
      // Autoplay refused (a muted inline video rarely is): the picture stays on its first frame. (Some engines'
      // play() returns nothing.)
      void Promise.resolve(element.play()).catch(() => undefined);
    }
  }, [stream]);
  return (
    <video
      ref={video}
      className={cx(styles['view'], styles[fit], mirrored && styles['mirrored'])}
      data-ui="media-stream-view"
      autoPlay
      playsInline
      muted={!audible}
      aria-hidden="true"
    >
      {/* A live call has no captions file; the slot keeps the element complete. */}
      <track kind="captions" />
    </video>
  );
}

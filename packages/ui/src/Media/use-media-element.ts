/**
 * The state of a media element a player owns (internal to packages/ui/src: AudioPlayer, VideoPlayer): playing, the position,
 * the length and the speed, the element's event handlers that keep them, and the MediaTransport props that drive it.
 */
import { useState, type RefObject } from 'react';
import type { MediaTransportProps } from '../types.ts';

/** The speeds the transport's button cycles through. */
export const PLAYBACK_RATES = [1, 1.5, 2] as const;

export interface MediaElementState<E extends HTMLMediaElement> {
  /** Spread on the element. */
  readonly events: {
    readonly onLoadedMetadata: (event: { readonly currentTarget: E }) => void;
    readonly onTimeUpdate: (event: { readonly currentTarget: E }) => void;
    readonly onPlay: () => void;
    readonly onPause: () => void;
    readonly onEnded: () => void;
  };
  /** Spread on MediaTransport. */
  readonly transport: Omit<MediaTransportProps, 'peaks' | 'extra'>;
}

/** `ref` is the player's own ref on the element (read only in handlers). */
export function useMediaElement<E extends HTMLMediaElement>(
  ref: RefObject<E | null>,
  duration?: number,
): MediaElementState<E> {
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [length, setLength] = useState(duration ?? 0);
  const [rateIndex, setRateIndex] = useState(0);
  const rate = PLAYBACK_RATES[rateIndex] ?? 1;

  return {
    events: {
      onLoadedMetadata: (event) => {
        const seconds = event.currentTarget.duration;
        if (Number.isFinite(seconds) && seconds > 0) setLength(seconds);
      },
      onTimeUpdate: (event) => {
        setPosition(event.currentTarget.currentTime);
      },
      onPlay: () => {
        setPlaying(true);
      },
      onPause: () => {
        setPlaying(false);
      },
      onEnded: () => {
        setPlaying(false);
        setPosition(0);
      },
    },
    transport: {
      playing,
      position,
      duration: length,
      rate,
      onToggle: () => {
        const element = ref.current;
        if (element === null) return;
        if (element.paused) {
          element.play().catch(() => {
            setPlaying(false);
          });
        } else {
          element.pause();
        }
      },
      onSeek: (seconds) => {
        setPosition(seconds);
        if (ref.current !== null) ref.current.currentTime = seconds;
      },
      onRateCycle: () => {
        const next = (rateIndex + 1) % PLAYBACK_RATES.length;
        setRateIndex(next);
        if (ref.current !== null) ref.current.playbackRate = PLAYBACK_RATES[next] ?? 1;
      },
    },
  };
}

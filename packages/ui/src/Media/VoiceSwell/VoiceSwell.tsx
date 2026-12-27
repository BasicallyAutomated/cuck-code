/**
 * VoiceSwell — voice mode's visual (props and when to use it: ../../types.ts): three wave lines drawn large in the
 * red thread (`--cc-color-motif`; the ink while the voice speaks), fading with depth. While someone is heard or the voice speaks, their height follows `level`
 * (written once per animation frame as a custom property on the svg, smoothed so it rises fast and settles slowly);
 * while thinking they drift sideways; idle, connecting and paused hold a low, still swell. Reduced motion: no
 * per-frame motion at all, the lines breathe in opacity (the stylesheet). Decorative (aria-hidden).
 */
import { useEffect, useRef } from 'react';
import type { VoiceActivity, VoiceSwellProps } from '../../types.ts';
import { cx } from '../../lib/cx.ts';
import styles from './VoiceSwell.module.css';
import { prefersReducedMotion } from '../../lib/motion.ts';

/** SVG path commands: move to, then relative quadratic curves. */
const PATH = { move: 'M', curve: 'q' } as const;
/** The viewBox's width: the lines run a wavelength past each side (they drift). */
const VIEW_WIDTH = 240;

/** One wavy line across the box and beyond, as quadratic curves alternating up and down. */
function wavePath(y: number, amplitude: number, wavelength: number): string {
  const half = wavelength / 2;
  const parts: (string | number)[] = [PATH.move, -wavelength, y];
  for (let x = -wavelength, up = true; x < VIEW_WIDTH + wavelength; x += half, up = !up) {
    parts.push(PATH.curve, half / 2, up ? -amplitude : amplitude, half, 0);
  }
  return parts.join(' ');
}

/** Top to bottom, the middle line boldest (the logo's air lines). */
const LINES = [
  { depth: 0.45, d: wavePath(28, 9, 80) },
  { depth: 1, d: wavePath(40, 12, 96) },
  { depth: 0.7, d: wavePath(52, 9, 72) },
] as const;

/** Activities whose height follows the live level. */
const LIVE: ReadonlySet<VoiceActivity> = new Set(['hearing', 'speaking', 'listening']);

/** How fast the swell follows the level: up at once, down gently. */
const RISE = 0.6;
const FALL = 0.08;

export function VoiceSwell({ activity, level, size = 'lg' }: VoiceSwellProps) {
  const svg = useRef<SVGSVGElement>(null);
  const live = LIVE.has(activity) && level !== undefined;

  useEffect(() => {
    const element = svg.current;
    if (element === null) return undefined;
    if (!live || prefersReducedMotion()) {
      element.style.removeProperty('--_level');
      return undefined;
    }
    let frame = 0;
    let smoothed = 0;
    const tick = (): void => {
      const now = Math.min(1, Math.max(0, level()));
      smoothed += (now - smoothed) * (now > smoothed ? RISE : FALL);
      element.style.setProperty('--_level', smoothed.toFixed(3));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [live, level]);

  return (
    <svg
      ref={svg}
      viewBox="0 0 240 80"
      className={cx(styles['swell'], styles[size])}
      data-ui="voice-swell"
      data-activity={activity}
      aria-hidden="true"
      focusable="false"
    >
      {LINES.map(({ depth, d }) => (
        <path key={depth} d={d} opacity={depth} />
      ))}
    </svg>
  );
}

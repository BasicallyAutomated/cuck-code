/**
 * SwellIndicator — a reply is on its way, the agent is working: the tag eye watching at text size (TagEye's art,
 * ../TagEye/art.tsx: the lid over the red pupil, the line under it; it opens from the logo as it appears, and the pupil
 * drifts from side to side and blinks). Under reduced motion it holds still, open. Beside a reply whose mark is shown,
 * that mark watches instead: say what the reply is doing in words there, without a second eye.
 *
 * The watcher itself is decorative (aria-hidden). With `label` the text sits beside it, visible and read in its
 * place ("Working…"); without one, name the state another way (a VisuallyHidden label, an aria-busy region).
 * Not a live region: a status that mounts with its text is not reliably announced, so announce the start or end
 * of a reply through useAnnounce (the timeline does). `compact` is the small mark for dense rows (a conversation
 * in the sidebar that is still streaming).
 */
import type { SwellIndicatorProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import { TagEyeArt } from '../TagEye/art.tsx';
import styles from './SwellIndicator.module.css';

export function SwellIndicator({ label, compact = false }: SwellIndicatorProps) {
  const watcher = (
    <TagEyeArt className={cx(styles['watcher'], compact && styles['compact'])} data-ui="swell-indicator" watching />
  );
  if (label === undefined) return watcher;
  return (
    <span className={styles['labelled']}>
      {watcher}
      <span>{label}</span>
    </span>
  );
}

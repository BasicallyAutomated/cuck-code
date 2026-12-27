/**
 * Watcher — the agent is working: the tag eye watching (TagEye's art, ../TagEye/art.tsx: the lid over the red pupil,
 * the line under it), opening from the logo as it appears, the pupil drifting from side to side and blinking. With
 * `label` it is a polite status (the name is announced, visually hidden); without one it is decorative, for a region
 * that already exposes `aria-busy` and a name. `once` looks around a single time and rests, open (a brand moment
 * such as the not-found page). Reduced motion: the open eye, the pupil centred.
 */
import type { WatcherProps } from '../types.ts';
import hidden from '../primitives/visually-hidden.module.css';
import { TagEyeArt } from '../TagEye/art.tsx';
import styles from './Watcher.module.css';

export function Watcher({ size = 'md', label, once = false, still = false }: WatcherProps) {
  const art = (
    <TagEyeArt className={styles[size]} data-ui="watcher" watching motion={still ? 'still' : once ? 'once' : 'loop'} />
  );
  if (label === undefined) return art;
  return (
    <span role="status" className={styles['status']} data-ui="watcher-status">
      {art}
      <span className={hidden['visually-hidden']}>{label}</span>
    </span>
  );
}

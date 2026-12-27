/**
 * Illustration — a spot illustration in the brand's line art: the mark (the tag eye) over simple tonal shapes, drawn
 * with the icon pen at every size, in the text ink with the iris in the red thread. Decorative unless `label` names it.
 */
import type { IllustrationProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import { SPOTS } from './spots.ts';
import styles from './Illustration.module.css';

export function Illustration({ name, size = 'md', label }: IllustrationProps) {
  const a11y = label === undefined ? { 'aria-hidden': true as const } : { role: 'img' as const, 'aria-label': label };
  return (
    <svg
      {...a11y}
      viewBox="0 0 96 96"
      focusable="false"
      data-ui="illustration"
      data-illustration={name}
      className={cx(styles['illustration'], styles[size])}
    >
      {SPOTS[name].map((path) => (
        <path
          key={path.d}
          d={path.d}
          opacity={path.depth}
          className={path.accent === true ? styles['accent'] : path.tone === true ? styles['tone'] : undefined}
          {...(path.accent === true ? { 'data-thread': '' } : {})}
        />
      ))}
    </svg>
  );
}

/**
 * Callout — a highlighted message (an insight, a tip, a warning): a tinted panel with a toned icon, an optional
 * title and the body. The tint follows the tone; text stays in the regular ink on every tint (checked pairs).
 */
import type { CalloutProps, IconName, Tone } from '../types.ts';
import { cx } from '../lib/cx.ts';
import { Icon } from '../Icon/Icon.tsx';
import styles from './Callout.module.css';

const TONE_ICON: Readonly<Record<Tone, IconName>> = {
  neutral: 'info',
  accent: 'info',
  success: 'success',
  warning: 'warning',
  danger: 'error',
};

export function Callout({ children, title, tone = 'accent', icon }: CalloutProps) {
  return (
    <div className={cx(styles['callout'], styles[tone])} data-ui="callout">
      <span className={styles['icon']}>
        <Icon name={icon ?? TONE_ICON[tone]} />
      </span>
      <div className={styles['content']}>
        {title === undefined ? null : <p className={styles['title']}>{title}</p>}
        <div className={styles['body']}>{children}</div>
      </div>
    </div>
  );
}

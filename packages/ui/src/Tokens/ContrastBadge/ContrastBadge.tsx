/**
 * ContrastBadge — a contrast ratio and its minimum with the verdict as an icon and in words. The ratio is rounded the
 * way `pnpm brand:check` prints it (two decimals) before the locale writes it, so the two always agree.
 */
import { t } from '../../adapters/strings.ts';
import type { ContrastBadgeProps } from '../../types.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import { formatMinimum, formatRatio } from './format.ts';
import styles from './ContrastBadge.module.css';

export function ContrastBadge({ ratio, min }: ContrastBadgeProps) {
  // The verdict is brand:check's: the unrounded ratio against the minimum.
  const pass = ratio >= min;
  const params = { ratio: formatRatio(ratio), min: formatMinimum(min) };
  return (
    <span
      className={cx(styles['contrast-badge'], pass ? styles['pass'] : styles['fail'])}
      data-ui="contrast-badge"
      data-pass={pass}
    >
      <Icon name={pass ? 'success' : 'error'} size="sm" />
      <span>{pass ? t('ui.contrastBadge.pass', params) : t('ui.contrastBadge.fail', params)}</span>
    </span>
  );
}

/** IconTile — an icon on a soft sunken square, the decorative mark of a thing in a card or row head. */
import type { IconTileProps } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { cx } from '../lib/cx.ts';
import styles from './IconTile.module.css';

export function IconTile({ icon, size = 'md', tone = 'neutral' }: IconTileProps) {
  return (
    <span className={cx(styles['icon-tile'], styles[size], styles[tone])} aria-hidden="true" data-ui="icon-tile">
      <Icon name={icon} size={size === 'sm' ? 'sm' : 'md'} />
    </span>
  );
}

/**
 * IconButton — an icon-only action. `label` is the accessible name (required by the type) and, unless
 * `tooltip={false}`, also the hover/focus tooltip. `pressed` makes it a toggle (aria-pressed). `badge` puts a
 * CountBadge pill on the icon's top end corner; the name stays `label` and the count becomes the button's
 * description ("3 unread"), as on a NavItem. Without a badge the button renders exactly as before.
 */
import { useId } from 'react';
import type { ControlSize, IconButtonProps } from '../types.ts';
import type { IconSize } from '../contract/app-contract.generated.ts';
import { Icon } from '../Icon/Icon.tsx';
import { cx } from '../lib/cx.ts';
import { formatBadgeCount, unreadDescription } from '../lib/count.ts';
import { Pressable } from '../primitives/Pressable.tsx';
import { Tooltip } from '../Tooltip/Tooltip.tsx';
import badgeStyles from '../CountBadge/CountBadge.module.css';
import styles from './IconButton.module.css';

const ICON_SIZE: Readonly<Record<ControlSize, IconSize>> = { sm: 'sm', md: 'md', lg: 'lg' };

export function IconButton({
  icon,
  label,
  variant = 'ghost',
  size = 'md',
  touch = false,
  pressed,
  disabled = false,
  tooltip = true,
  badge,
  ref,
  'aria-describedby': describedBy,
  ...rest
}: IconButtonProps) {
  const descriptionId = useId();
  const count = badge !== undefined && badge > 0 ? badge : undefined;
  const describedByIds = [describedBy, count === undefined ? undefined : descriptionId].filter(Boolean).join(' ');
  const button = (
    <Pressable
      {...rest}
      ref={ref}
      appearance={variant}
      data-ui="icon-button"
      aria-label={label}
      aria-pressed={pressed}
      aria-describedby={describedByIds === '' ? undefined : describedByIds}
      disabled={disabled}
      className={cx(
        styles['icon-button'],
        styles[size],
        touch && styles['touch'],
        count !== undefined && styles['with-badge'],
      )}
    >
      <Icon name={icon} size={ICON_SIZE[size]} />
      {count === undefined ? null : (
        <>
          <span className={cx(badgeStyles['count-badge'], badgeStyles['accent'], styles['badge'])} aria-hidden="true">
            <span className={badgeStyles['digits']}>{formatBadgeCount(count)}</span>
          </span>
          {/* `hidden` keeps it out of the button's name; aria-describedby still reads a directly referenced node. */}
          <span id={descriptionId} hidden>
            {unreadDescription(count)}
          </span>
        </>
      )}
    </Pressable>
  );
  return tooltip ? <Tooltip content={label}>{button}</Tooltip> : button;
}

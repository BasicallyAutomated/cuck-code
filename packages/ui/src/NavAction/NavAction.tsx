/**
 * NavAction — a control in the primary navigation that ACTS instead of navigating (opens the account dialog). It
 * takes the geometry of a NavItem in the same placement (pill around the glyph over a short label in the rail and
 * bottom tabs; a row in the drawer) and the same `nav`/`item` palettes, but it is a button, never the current page.
 * `current` marks it `aria-current="true"` with the current look while it holds the current page (the More tab).
 * `media` (an Avatar) takes the icon's place. `badge` draws a NavItem's count on the glyph and describes the
 * button by it, exactly as a NavItem does.
 */
import { useId } from 'react';
import type { NavActionProps } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { cx } from '../lib/cx.ts';
import { formatBadgeCount, navBadgeDescription as badgeDescription } from '../lib/count.ts';
import { Pressable } from '../primitives/Pressable.tsx';
import pressable from '../primitives/pressable.module.css';
import nav from '../NavItem/NavItem.module.css';
import styles from './NavAction.module.css';

export function NavAction({
  label,
  accessibleLabel,
  placement,
  icon,
  media,
  current,
  badge,
  ref,
  'aria-describedby': describedBy,
  ...rest
}: NavActionProps) {
  const descriptionId = useId();
  const count = badge !== undefined && badge > 0 ? badge : undefined;
  const glyph = (
    <span className={cx(nav['glyph'], media !== undefined && styles['media'])} aria-hidden="true">
      {media ?? (icon === undefined ? null : <Icon name={icon} size="md" />)}
      {count === undefined ? null : <span className={nav['badge']}>{formatBadgeCount(count)}</span>}
    </span>
  );
  const describedByIds = [describedBy, count === undefined ? undefined : descriptionId].filter(Boolean).join(' ');
  return (
    <Pressable
      {...rest}
      ref={ref}
      appearance={placement === 'drawer' ? 'item' : 'nav'}
      inset
      aria-label={accessibleLabel}
      aria-current={current === true ? 'true' : undefined}
      aria-describedby={describedByIds === '' ? undefined : describedByIds}
      data-ui="nav-action"
      data-placement={placement}
      className={cx(nav['nav-item'], nav[placement])}
    >
      {placement === 'drawer' ? (
        glyph
      ) : (
        <span
          className={cx(pressable['indicator'], nav['indicator'], media !== undefined && styles['media-indicator'])}
        >
          {glyph}
        </span>
      )}
      <span className={nav['label']}>{label}</span>
      {count === undefined ? null : (
        // `hidden` keeps it out of the button's name; aria-describedby still reads a directly referenced node.
        <span id={descriptionId} hidden>
          {badgeDescription(count)}
        </span>
      )}
    </Pressable>
  );
}

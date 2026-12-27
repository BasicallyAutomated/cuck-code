/**
 * NavItem — one destination in the NavRail (`rail`), BottomTabs (`tabs`) or navigation drawer (`drawer`).
 * Always a link with `aria-current="page"` on the current route — navigation, not tabs (the shell's `<nav>`
 * landmarks hold them). Visual states come from the shared palettes in pressable.module.css: rail and bottom
 * tabs use `nav` (the current destination lights a pill around its icon), drawer rows use `item`.
 *
 * A badge is a bare number on screen ("99+" above 99). Assistive technology gets it as the link's DESCRIPTION
 * ("3 new items"), not inside its name: the name stays the destination ("Chat") — what voice-control users say
 * and what a screen reader announces first — and a lone "3" would not say what it counts.
 */
import { useId, type MouseEvent } from 'react';
import { useInRouter } from '../adapters/router.ts';
import type { NavItemProps } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { formatBadgeCount, navBadgeDescription as badgeDescription } from '../lib/count.ts';
import { cx } from '../lib/cx.ts';
import { useRouterLink, type LinkIntentProps } from '../Link/useRouterLink.ts';
import { LinkBase } from '../primitives/LinkBase.tsx';
import pressable from '../primitives/pressable.module.css';
import styles from './NavItem.module.css';

interface ContentProps {
  readonly placement: NavItemProps['placement'];
  readonly icon: NavItemProps['icon'];
  readonly label: NavItemProps['label'];
  /** A positive badge count, or undefined for no badge. */
  readonly count: number | undefined;
  readonly descriptionId: string;
}

function NavItemContent({ placement, icon, label, count, descriptionId }: ContentProps) {
  const glyph = (
    <span className={styles['glyph']}>
      <Icon name={icon} size="md" />
      {count !== undefined ? (
        <span className={styles['badge']} aria-hidden="true">
          {formatBadgeCount(count)}
        </span>
      ) : null}
    </span>
  );
  return (
    <>
      {placement === 'drawer' ? (
        glyph
      ) : (
        // The pill the `nav` palette lights for the current destination (and on hover).
        <span className={cx(pressable['indicator'], styles['indicator'])}>{glyph}</span>
      )}
      <span className={styles['label']}>{label}</span>
      {count !== undefined ? (
        // `hidden` keeps it out of the link's name; aria-describedby still reads a directly referenced node.
        <span id={descriptionId} hidden>
          {badgeDescription(count)}
        </span>
      ) : null}
    </>
  );
}

/** The badge count worth showing (positive), and the id that describes the link when there is one. */
function useBadge(badge: number | undefined): { count: number | undefined; descriptionId: string } {
  const descriptionId = useId();
  return { count: badge !== undefined && badge > 0 ? badge : undefined, descriptionId };
}

// Rail and bottom tabs light a pill around the icon; drawer rows are full-width rows of the item palette.
const variantFor = (placement: NavItemProps['placement']): 'item' | 'nav' => (placement === 'drawer' ? 'item' : 'nav');

interface NavItemLinkProps {
  readonly item: NavItemProps;
  readonly href: string;
  readonly onClick?: ((event: MouseEvent<HTMLAnchorElement>) => void) | undefined;
  readonly intent?: Partial<LinkIntentProps>;
}

function NavItemLink({ item, href, onClick, intent }: NavItemLinkProps) {
  const { count, descriptionId } = useBadge(item.badge);
  return (
    <LinkBase
      {...intent}
      href={href}
      onClick={onClick}
      variant={variantFor(item.placement)}
      inset
      data-ui="nav-item"
      // Read by the toast stack (Toast.module.css): bottom tabs on screen lift toasts above the tab bar.
      data-placement={item.placement}
      aria-current={item.current ? 'page' : undefined}
      aria-describedby={count !== undefined ? descriptionId : undefined}
      className={cx(styles['nav-item'], styles[item.placement])}
    >
      <NavItemContent
        placement={item.placement}
        icon={item.icon}
        label={item.label}
        count={count}
        descriptionId={descriptionId}
      />
    </LinkBase>
  );
}

function RouterNavItem(props: NavItemProps) {
  const { href, onClick, intent } = useRouterLink(props.to);
  return <NavItemLink item={props} href={href} onClick={onClick} intent={intent} />;
}

export function NavItem(props: NavItemProps) {
  // Outside a router (isolated tests, the boot error path) it degrades to a plain document link.
  return useInRouter() ? <RouterNavItem {...props} /> : <NavItemLink item={props} href={props.to} />;
}

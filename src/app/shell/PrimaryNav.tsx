import { memo, useState } from 'react';
import { useLocation } from 'react-router';
import { useCopy } from '../../copy/index.ts';
import { useRenderProbe } from '../../dev/probes.ts';
import { BrandMark, Dialog, NavAction, NavItem } from '@cuckcode/ui';
import { railNav, splitCompactNav, type NavEntry } from '../features/derive.ts';
import { AccountControl } from './account/AccountControl.tsx';
import { SearchTool } from './essentials.tsx';
import { SHELL_TOOLS } from './shell-tools.ts';
import { useNavBadge } from './nav-badge.ts';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import styles from './nav.module.css';
import type { PageId } from './route-handle.ts';

export interface PrimaryNavProps {
  /** 'rail' on medium/expanded (inline-start column), 'tabs' on compact (bottom bar). */
  readonly placement: 'rail' | 'tabs';
  readonly currentPageId: PageId | null;
  /** The destinations, in nav order: APP_FEATURES.nav (derived from the enabled feature manifests). */
  readonly entries: readonly NavEntry[];
  /** Bottom tabs only: more entries than this overflow into a "More" sheet (COMPACT_NAV_MAX_TABS). */
  readonly maxTabs: number;
}

/**
 * The app's primary navigation: a `<nav>` landmark with a list of links, the current one marked
 * `aria-current="page"` (by NavItem), marked `data-primary-nav` for tests. Deliberately NOT a tablist: these are page links, each its own tab stop.
 * The rail opens with the brand mark and holds at most seven places (A2.40, UI-SPEC § 2.2): the primary entries,
 * `end` ones (the Lab) pinned to its bottom edge with Search, above the signed-in user's picture, which opens the
 * account menu holding the secondary destinations (`nav.secondary`: Admin, Integrations, Developers) and Settings.
 * The bell is not on the rail: a notification is not a place, so it sits in every page's header (ShellHeader). The rail scrolls when it runs out of room; the bottom tabs
 * instead keep the highest-priority entries and move the rest into a "More" sheet.
 */
export const PrimaryNav = memo(function PrimaryNav({ placement, currentPageId, entries, maxTabs }: PrimaryNavProps) {
  useRenderProbe('shell.nav');
  const t = useCopy();
  const { tabs, more } =
    placement === 'tabs' ? splitCompactNav(entries, maxTabs) : { tabs: railNav(entries), more: [] };
  const secondary = placement === 'rail' ? entries.filter((entry) => entry.secondary) : [];
  return (
    // `data-primary-nav`: the stable hook for what must find THE app navigation whatever the language and whatever
    // other <nav> a page holds (the legal links' footer, a page's own): tests/native/specs/routes.e2e.ts.
    <nav
      aria-label={t('shell.primaryNav')}
      className={placement === 'rail' ? styles['rail'] : styles['tabs']}
      data-primary-nav=""
    >
      {placement === 'rail' ? (
        <div className={styles['brand']}>
          <BrandMark size="md" decorative />
        </div>
      ) : null}
      <ul className={styles['list']}>
        {tabs.map((entry) => (
          <li
            key={entry.id}
            className={[styles['item'], placement === 'rail' && entry.end ? styles['end'] : null]
              .filter(Boolean)
              .join(' ')}
          >
            <NavEntryItem entry={entry} current={entry.id === currentPageId} placement={placement} />
          </li>
        ))}
        {more.length > 0 ? (
          <li className={styles['item']}>
            <NavMore entries={more} currentPageId={currentPageId} />
          </li>
        ) : null}
        {/*
          The rail's foot, under the pinned destinations: search (the command palette) and the signed-in user's
          picture, which opens the account menu (compact: the picture is in the page header).
        */}
        {placement === 'rail' && CAPABILITIES.commandPalette.enabled ? (
          <li className={[styles['item'], styles['end']].join(' ')}>
            <SearchTool placement="rail" />
          </li>
        ) : null}
        {placement === 'rail'
          ? SHELL_TOOLS.map(({ featureId, Tool }) => (
              <li key={featureId} className={[styles['item'], styles['end']].join(' ')}>
                <Tool placement="rail" current={currentPageId === featureId} />
              </li>
            ))
          : null}
        {placement === 'rail' ? (
          <li className={[styles['item'], styles['end']].join(' ')}>
            <AccountControl placement="rail" secondary={secondary} />
          </li>
        ) : null}
      </ul>
    </nav>
  );
});

/** One destination, with its count when the feature declares one (`nav.badge`). */
function NavEntryItem({
  entry,
  current,
  placement,
}: {
  readonly entry: NavEntry;
  readonly current: boolean;
  readonly placement: 'rail' | 'tabs' | 'drawer';
}) {
  const t = useCopy();
  const badge = useNavBadge(entry.badge);
  return (
    <NavItem
      to={entry.to}
      icon={entry.icon}
      label={t(entry.titleKey)}
      current={current}
      placement={placement}
      {...(badge === undefined ? {} : { badge })}
    />
  );
}

/**
 * The bottom bar's last tab when entries overflow: a NavAction that opens a bottom sheet listing the rest as
 * NavItems (the current one `aria-current`). While the current page is one of them, More itself shows as the
 * current tab (`aria-current="true"` and the current look), so the bar always marks where the user is. The sheet belongs to the location it opened on, so following one
 * of its links (any navigation) closes it.
 */
function NavMore({
  entries,
  currentPageId,
}: {
  readonly entries: readonly NavEntry[];
  readonly currentPageId: PageId | null;
}) {
  const t = useCopy();
  const location = useLocation();
  const [openOn, setOpenOn] = useState<string | null>(null);
  // Any navigation closes it for good: Back to the location it opened on must not bring it back.
  if (openOn !== null && openOn !== location.key) setOpenOn(null);
  const open = openOn === location.key;
  return (
    <>
      <NavAction
        placement="tabs"
        icon="more"
        label={t('shell.navMore.label')}
        // The current page is one of the overflowed destinations: More is the current tab.
        current={entries.some((entry) => entry.id === currentPageId)}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setOpenOn(location.key);
        }}
      />
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpenOn(next ? location.key : null);
        }}
        title={t('shell.navMore.title')}
        presentation="sheet"
      >
        <ul className={styles['sheet-list']}>
          {entries.map((entry) => (
            <li key={entry.id} className={styles['sheet-item']}>
              <NavEntryItem entry={entry} current={entry.id === currentPageId} placement="drawer" />
            </li>
          ))}
        </ul>
      </Dialog>
    </>
  );
}

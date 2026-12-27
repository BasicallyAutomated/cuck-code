/**
 * Settings, as a dialog over the current page (opened from the profile picture), in eight groups
 * (./settings-groups.ts). Only the open group is mounted: its sections' code loads, their queries run and their
 * pollers tick while it is open, and nothing does while the dialog is closed.
 *
 *  - Where there is room (medium and expanded, the desktop window): the search and the groups on the inline-start
 *    side, the open group beside them. ↑/↓ move through the groups, Ctrl+F or / goes to the search.
 *  - On a phone: a full-screen page at a time. The start lists the groups under the search; a group is a page of its
 *    own (a history entry, so Back and Escape go group → list → closed).
 *
 * The address (`?settings=<group>[/<section>]`, src/app/shell/settings-dialog.ts) says what is open; an older
 * `?settings=<section id>` link still lands on its section. The server-backed rows read the SettingsStore, so a
 * toggle re-renders them alone. Without `onNavigate` (a test, a preview outside the router) the dialog keeps its
 * address itself.
 */
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { SettingsGroupId } from '../../api/contract/index.ts';
import type { SettingsReveal } from '../../app/features/FeatureSettingsSections.tsx';
import { sectionShown } from '../../app/features/settings-sections.ts';
import { useServices } from '../../app/services.ts';
import { useAccountAccess } from '../../app/shell/account/account-access.ts';
import { useShellLayout } from '../../app/shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import { Dialog, Heading, HelpArticleList, Text, type HelpArticleSummary } from '@cuckcode/ui';
import { FIRST_GROUP, parseSettingsAddress, SETTINGS_GROUPS, settingsAddress } from './settings-groups.ts';
import { groupOfSection, sectionsOf, SETTINGS_SECTIONS } from './settings-registry.ts';
import { SettingsGroupPage } from './SettingsGroupPage.tsx';
import { SettingsNav } from './SettingsNav.tsx';
import { SettingsSearchField, SettingsSearchResults } from './SettingsSearch.tsx';
import { SettingsStoreProvider } from './SettingsStore.tsx';
import styles from './settings.module.css';
import { useDialogKeys, useScrollTopOn } from './use-dialog-keys.ts';
import { usePluginSettingsEntries } from './use-plugin-settings.ts';

// The first group's code starts loading with the dialog's own (its sections then render without a second wait).
for (const section of SETTINGS_SECTIONS) {
  if (section.group === FIRST_GROUP) section.load().catch(() => undefined);
}

export interface SettingsDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The `?settings` value ('' or absent: the start). */
  readonly address?: string;
  /** Moves to another address: a new history entry (`push`, a phone's page) or in place. */
  readonly onNavigate?: (address: string, how: 'push' | 'replace') => void;
  /** One page back (a phone's group page): the router's Back, or the start. */
  readonly onBack?: () => void;
}

export function SettingsDialog({ open, onOpenChange, address = '', onNavigate, onBack }: SettingsDialogProps) {
  const t = useCopy();
  const { layout } = useShellLayout();
  // Outside a router the dialog keeps its address itself.
  const [own, setOwn] = useState(address);
  const local = onNavigate === undefined;
  const navigate = useCallback(
    (to: string, how: 'push' | 'replace') => {
      if (onNavigate === undefined) setOwn(to);
      else onNavigate(to, how);
    },
    [onNavigate],
  );
  const back = useCallback(() => {
    if (onBack === undefined) setOwn('');
    else onBack();
  }, [onBack]);
  const compact = layout === 'compact';
  // A phone's page opens on its title, not the search (which would bring up the keyboard).
  const title = useRef<HTMLHeadingElement>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('shell.routes.settings')}
      hideTitle
      size="wide"
      {...(compact ? { initialFocus: title } : {})}
    >
      <SettingsStoreProvider>
        <SettingsBody compact={compact} address={local ? own : address} navigate={navigate} back={back} title={title} />
      </SettingsStoreProvider>
    </Dialog>
  );
}

interface SettingsBodyProps {
  readonly compact: boolean;
  readonly address: string;
  readonly navigate: (address: string, how: 'push' | 'replace') => void;
  readonly back: () => void;
  /** A phone page's title: where focus goes when a page opens. */
  readonly title: RefObject<HTMLHeadingElement | null>;
}

/** Everything inside the dialog: it re-renders only when the address, the layout or the search changes. */
const SettingsBody = memo(function SettingsBody({ compact, address, navigate, back, title }: SettingsBodyProps) {
  const t = useCopy();
  const { platform } = useServices();
  const [query, setQuery] = useState('');
  const [token, setToken] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const location = useMemo(() => parseSettingsAddress(address, groupOfSection), [address]);
  const plugins = usePluginSettingsEntries();
  const access = useAccountAccess();
  // A group with nothing to offer here (every section switched off, desktop-only or not this person's, and no
  // plugin's) is not listed.
  const groups = useMemo(() => {
    const fromPlugins = new Set(plugins.map((entry) => entry.group));
    return SETTINGS_GROUPS.filter(
      (group) =>
        sectionsOf(group.id, platform).some((section) => sectionShown(section, access)) || fromPlugins.has(group.id),
    );
  }, [platform, plugins, access]);
  const reveal = useMemo<SettingsReveal | null>(
    () => (location.section === null ? null : { id: location.section, token }),
    [location.section, token],
  );

  const how = compact ? 'push' : 'replace';
  const openGroup = useCallback(
    (group: SettingsGroupId) => {
      navigate(settingsAddress({ group, section: null }), how);
    },
    [navigate, how],
  );
  const openResult = useCallback(
    (group: SettingsGroupId, section: string | null) => {
      setQuery('');
      setToken((value) => value + 1);
      navigate(settingsAddress({ group, section }), how);
    },
    [navigate, how],
  );

  const keys = useDialogKeys<HTMLDivElement>({
    search,
    // On a phone's group page, Escape goes back to the groups list (the dialog closes from there).
    escapeBack: compact && location.group !== null ? back : null,
  });
  const pane = useScrollTopOn<HTMLDivElement>(location.group ?? '');
  // A phone moves page by page: each new page's title takes focus (the row that opened it is gone).
  useLayoutEffect(() => {
    if (compact) title.current?.focus();
  }, [compact, location.group, title]);
  const field = <SettingsSearchField ref={search} value={query} onChange={setQuery} />;
  const results =
    query.trim() === '' ? null : <SettingsSearchResults query={query} onOpen={openResult} plugins={plugins} />;

  if (compact) {
    return (
      <div ref={keys}>
        {location.group === null ? (
          <div className={styles['page']}>
            <div className={styles['page-header']}>
              <Heading level={2} size="xl" tabIndex={-1} ref={title}>
                {t('shell.routes.settings')}
              </Heading>
            </div>
            {field}
            {results ?? <GroupList groups={groups} onOpen={openGroup} />}
          </div>
        ) : (
          <SettingsGroupPage group={location.group} reveal={reveal} onBack={back} title={title} />
        )}
      </div>
    );
  }

  const current = location.group ?? FIRST_GROUP;
  return (
    <div ref={keys} className={styles['layout']}>
      <nav className={styles['nav']} aria-label={t('settings.groups.label')}>
        <Text as="span" size="lg" weight="semibold">
          {t('shell.routes.settings')}
        </Text>
        {field}
        <SettingsNav groups={groups} current={results === null ? current : null} onOpen={openGroup} />
      </nav>
      <div ref={pane} className={styles['pane']}>
        {results ?? <SettingsGroupPage group={current} reveal={reveal} />}
      </div>
    </div>
  );
});

/** A phone's start: the groups as rows (icon, title, one-line summary), each opening its page. */
const GroupList = memo(function GroupList({
  groups,
  onOpen,
}: {
  readonly groups: typeof SETTINGS_GROUPS;
  readonly onOpen: (group: SettingsGroupId) => void;
}) {
  const t = useCopy();
  const rows: HelpArticleSummary[] = groups.map((group) => ({
    id: group.id,
    title: t(group.titleKey),
    summary: t(group.summaryKey),
    icon: group.icon,
  }));
  return (
    <HelpArticleList
      label={t('settings.groups.label')}
      articles={rows}
      hideCategory
      onOpen={(id) => {
        const group = groups.find((entry) => entry.id === id);
        if (group !== undefined) onOpen(group.id);
      }}
    />
  );
});

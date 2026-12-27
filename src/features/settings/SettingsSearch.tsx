/**
 * The settings dialog's search: the field (always first in its column, Ctrl+F or / reaches it) and its results,
 * from the static index (./settings-search.ts), which reads copy only: searching never loads or mounts a section.
 * Each result names the setting and where it lives (Group › Section); opening one goes there.
 */
import { memo, useMemo, type Ref } from 'react';
import type { SettingsGroupId } from '../../api/contract/index.ts';
import { sectionShown } from '../../app/features/settings-sections.ts';
import { useServices } from '../../app/services.ts';
import { useAccountAccess } from '../../app/shell/account/account-access.ts';
import { useCopy } from '../../copy/index.ts';
import { HelpArticleList, TextField, type HelpArticleSummary, type IconName } from '@cuckcode/ui';
import { groupById, SETTINGS_GROUPS } from './settings-groups.ts';
import { SETTINGS_SECTIONS } from './settings-registry.ts';
import { buildSearchIndex, searchSettings, type SettingsSearchEntry } from './settings-search.ts';
import type { PluginSettingsEntry } from './use-plugin-settings.ts';

export interface SettingsSearchFieldProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly ref: Ref<HTMLInputElement>;
}

export function SettingsSearchField({ value, onChange, ref }: SettingsSearchFieldProps) {
  const t = useCopy();
  return (
    <TextField
      ref={ref}
      type="search"
      label={t('settings.search.label')}
      hideLabel
      placeholder={t('settings.search.placeholder')}
      autoComplete="off"
      value={value}
      onChange={onChange}
    />
  );
}

export interface SettingsSearchResultsProps {
  readonly query: string;
  readonly onOpen: (group: SettingsGroupId, section: string | null) => void;
  /** The plugins' sections (found by their titles; a result opens their group). */
  readonly plugins: readonly PluginSettingsEntry[];
}

export const SettingsSearchResults = memo(function SettingsSearchResults({
  query,
  onOpen,
  plugins,
}: SettingsSearchResultsProps) {
  const t = useCopy();
  const { platform } = useServices();
  const access = useAccountAccess();
  const index = useMemo(
    () =>
      buildSearchIndex(
        SETTINGS_GROUPS,
        SETTINGS_SECTIONS.filter((section) => section.available(platform) && sectionShown(section, access)),
        (key) => String(t(key)),
        plugins,
      ),
    [platform, t, plugins, access],
  );
  const results = useMemo(() => searchSettings(index, query), [index, query]);
  const articles: HelpArticleSummary[] = results.map((entry, position) => ({
    id: String(position),
    title: entry.label,
    summary: where(entry, t),
    ...iconOf(entry.group),
  }));
  return (
    <HelpArticleList
      label={t('settings.search.results')}
      articles={articles}
      hideCategory
      empty={t('settings.search.empty', { query: query.trim() })}
      onOpen={(id) => {
        const entry = results[Number(id)];
        if (entry !== undefined) onOpen(entry.group, entry.section);
      }}
    />
  );
});

const iconOf = (group: SettingsGroupId): { readonly icon?: IconName } => {
  const icon = groupById(group)?.icon;
  return icon === undefined ? {} : { icon };
};

/** Where a result lives: its group (a section, or the group itself), or Group › Section (a setting in it). */
function where(entry: SettingsSearchEntry, t: ReturnType<typeof useCopy>): string {
  // A plugin's section: it lives in its group.
  if (entry.section === null && entry.sectionTitle !== null) return entry.groupTitle;
  if (entry.section === null) return String(t(groupById(entry.group)?.summaryKey ?? 'settings.search.results'));
  if (entry.sectionTitle === null || entry.label === entry.sectionTitle) return entry.groupTitle;
  return String(t('settings.search.path', { group: entry.groupTitle, section: entry.sectionTitle }));
}

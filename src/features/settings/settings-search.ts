/**
 * The settings dialog's search: a static index of the groups, their sections and the settings each names (its
 * manifest `keywords`), built from copy, so a search never loads or mounts a section. Matching ignores case and
 * accents ("notificacion" finds "Notificación") and is a substring match; results whose words start with the query
 * come first, then the rest, in navigation order.
 */
import type { SettingsGroupId } from '../../api/contract/index.ts';
import type { PlainCopyKey } from '../../copy/index.ts';

/** At most this many results. */
export const SEARCH_LIMIT = 20;

export interface SettingsSearchEntry {
  readonly group: SettingsGroupId;
  /** Null: the group itself. */
  readonly section: string | null;
  readonly groupTitle: string;
  readonly sectionTitle: string | null;
  /** What matched: the group's, the section's or one setting's own words. */
  readonly label: string;
  /** `label`, folded for matching. */
  readonly folded: string;
}

/** Lower case without accents (NFD splits them off as combining marks). */
export function foldForSearch(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
}

export interface SearchIndexGroup {
  readonly id: SettingsGroupId;
  readonly titleKey: PlainCopyKey;
}

export interface SearchIndexSection {
  readonly id: string;
  readonly group: SettingsGroupId;
  readonly titleKey: PlainCopyKey;
  readonly keywords: readonly PlainCopyKey[];
}

/** A plugin's section: its title is the plugin's own text, and a result for it opens its group. */
export interface SearchIndexPluginSection {
  readonly group: SettingsGroupId;
  readonly title: string;
}

/**
 * The index, in navigation order: each group, then its sections, each followed by its settings, then the plugins'
 * sections in it (drawn after the group's own).
 */
export function buildSearchIndex(
  groups: readonly SearchIndexGroup[],
  sections: readonly SearchIndexSection[],
  text: (key: PlainCopyKey) => string,
  plugins: readonly SearchIndexPluginSection[] = [],
): SettingsSearchEntry[] {
  const entries: SettingsSearchEntry[] = [];
  const add = (entry: Omit<SettingsSearchEntry, 'folded'>): void => {
    entries.push({ ...entry, folded: foldForSearch(entry.label) });
  };
  for (const group of groups) {
    const groupTitle = text(group.titleKey);
    add({ group: group.id, section: null, groupTitle, sectionTitle: null, label: groupTitle });
    for (const section of sections) {
      if (section.group !== group.id) continue;
      const sectionTitle = text(section.titleKey);
      add({ group: group.id, section: section.id, groupTitle, sectionTitle, label: sectionTitle });
      const seen = new Set([sectionTitle]);
      for (const key of section.keywords) {
        const label = text(key);
        if (seen.has(label)) continue;
        seen.add(label);
        add({ group: group.id, section: section.id, groupTitle, sectionTitle, label });
      }
    }
    for (const plugin of plugins) {
      if (plugin.group !== group.id) continue;
      add({ group: group.id, section: null, groupTitle, sectionTitle: plugin.title, label: plugin.title });
    }
  }
  return entries;
}

const startsAWord = (folded: string, query: string): boolean =>
  folded.startsWith(query) || folded.includes(` ${query}`);

/** The entries matching `query` (blank: none), best first, at most `limit`. */
export function searchSettings(
  index: readonly SettingsSearchEntry[],
  query: string,
  limit: number = SEARCH_LIMIT,
): SettingsSearchEntry[] {
  const folded = foldForSearch(query.trim());
  if (folded === '') return [];
  const matches = index.filter((entry) => entry.folded.includes(folded));
  const first = matches.filter((entry) => startsAWord(entry.folded, folded));
  const rest = matches.filter((entry) => !startsAWord(entry.folded, folded));
  return [...first, ...rest].slice(0, limit);
}

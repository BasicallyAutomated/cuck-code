/**
 * The settings dialog's groups: its navigation, one group on screen at a time. Each section (built in, a feature's
 * manifest `settingsSections`, the shell's, a plugin's) names its `group`; one without falls into Advanced. Light on
 * purpose (no React): the address helpers below are what the URL and the tests read.
 *
 * Addresses (`?settings=<address>`): empty for the dialog's start (the groups list on a phone, the first group
 * elsewhere), `<group>`, or `<group>/<section>` (scrolled to that section). A bare section id is an older link
 * (`?settings=workbench-myAccounts` from a notification, a palette command or the docs): it resolves to its group.
 */
import { SETTINGS_GROUP_IDS, type SettingsGroupId } from '../../api/contract/index.ts';
import type { PlainCopyKey } from '../../copy/index.ts';
import type { IconName } from '@cuckcode/ui';

export interface SettingsGroup {
  readonly id: SettingsGroupId;
  readonly icon: IconName;
  readonly titleKey: PlainCopyKey;
  readonly summaryKey: PlainCopyKey;
  /** Ascending: the navigation's order. */
  readonly order: number;
}

const group = (id: SettingsGroupId, icon: IconName, order: number): SettingsGroup => ({
  id,
  icon,
  order,
  titleKey: `settings.groups.${id}.title`,
  summaryKey: `settings.groups.${id}.summary`,
});

/** The one list of groups, in navigation order (the ids are the contract's: plugins name them too). */
export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  group('general', 'settings', 10),
  group('appearance', 'theme', 20),
  group('ai', 'assistant', 30),
  group('machines', 'deviceDesktop', 40),
  group('connections', 'connector', 50),
  group('data', 'memory', 60),
  group('privacy', 'security', 70),
  group('advanced', 'tool', 80),
].sort((a, b) => a.order - b.order);

/** Where a section without a group goes. */
export const FALLBACK_GROUP: SettingsGroupId = 'advanced';
/** The group the dialog opens on where there is room for the navigation beside it. */
export const FIRST_GROUP: SettingsGroupId = SETTINGS_GROUPS[0]?.id ?? 'general';

export const isSettingsGroupId = (value: string): value is SettingsGroupId =>
  (SETTINGS_GROUP_IDS as readonly string[]).includes(value);

export const groupById = (id: SettingsGroupId): SettingsGroup | undefined =>
  SETTINGS_GROUPS.find((group) => group.id === id);

/** What an address shows: the start (`group: null`), a group, or a group scrolled to one of its sections. */
export interface SettingsLocation {
  readonly group: SettingsGroupId | null;
  readonly section: string | null;
}

export const SETTINGS_START: SettingsLocation = { group: null, section: null };

/**
 * Older section ids that no longer exist as their own section, and where they live now (Settings › AI memory and
 * System notifications were merged into Projects & data › Memory and General › Notifications).
 */
const RENAMED_SECTIONS: Readonly<Record<string, string>> = {
  'memory-all': 'agents-memory',
  'shell-system-notifications': 'notifications',
};

/**
 * Reads an address. `groupOf` answers a section id's group (the registry's), or undefined for one this build does
 * not have; an address it cannot place opens the start, never an error.
 */
export function parseSettingsAddress(
  raw: string | null,
  groupOf: (sectionId: string) => SettingsGroupId | undefined,
): SettingsLocation {
  const value = (raw ?? '').trim();
  if (value === '') return SETTINGS_START;
  const [head = '', ...rest] = value.split('/');
  const tail = rest.join('/');
  if (isSettingsGroupId(head)) {
    if (tail === '') return { group: head, section: null };
    const section = RENAMED_SECTIONS[tail] ?? tail;
    return { group: head, section: groupOf(section) === head ? section : null };
  }
  // An older link: a bare section id.
  const section = RENAMED_SECTIONS[head] ?? head;
  const group = groupOf(section);
  return group === undefined ? SETTINGS_START : { group, section };
}

/** The address of a location (the inverse of parseSettingsAddress). */
export function settingsAddress(location: SettingsLocation): string {
  if (location.group === null) return '';
  return location.section === null ? location.group : `${location.group}/${location.section}`;
}

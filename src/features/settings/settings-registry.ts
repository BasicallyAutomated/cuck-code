/**
 * Every settings section this build has, built once at module load: the dialog's own (Chat, Notifications, Look,
 * Accessibility, Data & privacy, About), the enabled features' manifest `settingsSections` and the shell's
 * (src/app/shell/settings-sections.ts), each in its group and sorted by `order` there. Plugins' sections are added at
 * run time by the group page (src/app/plugins). Nothing here renders, fetches or loads a section: the group page
 * mounts the open group's views, a hovered group prefetches its code, and the search reads titles and keywords.
 */
import { lazy } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { SettingsGroupId } from '../../api/contract/index.ts';
import { settingsSectionViews, type SettingsSectionView } from '../../app/features/settings-sections.ts';
import { APP_FEATURES } from '../../app/features/registry.ts';
import { SHELL_SETTINGS_SECTIONS } from '../../app/shell/settings-sections.ts';
import type { PlainCopyKey } from '../../copy/index.ts';
import type { Platform } from '../../platform/types.ts';
import { AboutSection } from './AboutSection.tsx';
import { ChatRows, DataPrivacyRows, NotificationsRows } from './AccountSections.tsx';
import { TimeZoneSection } from './TimeZoneSection.tsx';
import { SETTINGS_GROUPS } from './settings-groups.ts';
import type { ComponentType } from 'react';

const always = (): boolean => true;

/** A section of the dialog itself, already in its chunk (the first group opens without a second request). */
function own(
  id: string,
  group: SettingsGroupId,
  order: number,
  titleKey: PlainCopyKey,
  keywords: readonly PlainCopyKey[],
  Component: ComponentType,
  selfFramed = false,
): SettingsSectionView {
  return {
    id,
    group,
    order,
    titleKey,
    keywords,
    available: always,
    load: () => Promise.resolve({ Component }),
    Component,
    selfFramed,
  };
}

/** A section of the dialog in a chunk of its own (a group further down the navigation). */
function ownLazy(
  id: string,
  group: SettingsGroupId,
  order: number,
  titleKey: PlainCopyKey,
  keywords: readonly PlainCopyKey[],
  load: () => Promise<{ readonly Component: ComponentType }>,
): SettingsSectionView {
  return {
    id,
    group,
    order,
    titleKey,
    keywords,
    available: always,
    load,
    Component: lazy(() => load().then((module) => ({ default: module.Component }))),
    selfFramed: true,
  };
}

const OWN_SECTIONS: readonly SettingsSectionView[] = [
  own(
    'chat',
    'general',
    10,
    'settings.general.title',
    [
      'settings.general.sendOnEnter.label',
      'settings.general.showTimestamps.label',
      'settings.general.compactMessages.label',
    ],
    ChatRows,
  ),
  // Where the person is: the time zone the agents, Claude Code and the app's notes give times in (2026-12-12).
  own('time-zone', 'general', 15, 'settings.region.title', ['settings.region.timeZone.label'], TimeZoneSection),
  own(
    'notifications',
    'general',
    20,
    'settings.notifications.title',
    [
      'settings.notifications.desktop.label',
      'settings.notifications.sound.label',
      ...(CAPABILITIES.notifications.center && CAPABILITIES.notifications.osNotifications
        ? (['shell.notifications.settings.label'] as const)
        : []),
    ],
    NotificationsRows,
  ),
  own(
    'about',
    'general',
    90,
    'settings.about.title',
    ['settings.search.terms.version', 'settings.about.licences.open'],
    AboutSection,
    true,
  ),
  ownLazy(
    'look',
    'appearance',
    10,
    'settings.appearance.title',
    [
      'settings.appearance.theme.label',
      ...(CAPABILITIES.personalize.themes ? (['settings.search.terms.themes'] as const) : []),
      'personalize.namingStyle.label',
      'settings.appearance.zoom.label',
    ],
    () => import('./AppearanceSection.tsx').then((module) => ({ Component: module.AppearanceSection })),
  ),
  ...(CAPABILITIES.personalize.accessibility
    ? [
        ownLazy(
          'accessibility',
          'appearance',
          20,
          'personalize.accessibility.title',
          [
            'personalize.accessibility.motion.label',
            'personalize.accessibility.contrast.label',
            'personalize.accessibility.textSize.label',
            ...(CAPABILITIES.personalize.readingFont ? (['personalize.accessibility.font.label'] as const) : []),
            'personalize.accessibility.underlineLinks.label',
            'personalize.accessibility.focusEmphasis.label',
          ],
          () =>
            import('../../app/personalize/AccessibilitySection.tsx').then((module) => ({
              Component: module.AccessibilitySection,
            })),
        ),
      ]
    : []),
  own(
    'dataPrivacy',
    'privacy',
    10,
    'settings.dataPrivacy.title',
    ['settings.dataPrivacy.saveHistory.label', 'settings.dataPrivacy.shareUsageData.label'],
    DataPrivacyRows,
  ),
];

const groupRank = new Map(SETTINGS_GROUPS.map((group, index) => [group.id, index]));

/** Every section, in navigation order: by group, then by `order` (stable: equal orders keep their place). */
export const SETTINGS_SECTIONS: readonly SettingsSectionView[] = [
  ...OWN_SECTIONS,
  ...settingsSectionViews([...APP_FEATURES.settingsSections, ...SHELL_SETTINGS_SECTIONS]),
].sort((a, b) => (groupRank.get(a.group) ?? 0) - (groupRank.get(b.group) ?? 0) || a.order - b.order);

const BY_ID = new Map(SETTINGS_SECTIONS.map((section) => [section.id, section]));

/** A section's group, or undefined for a section this build does not have. */
export const groupOfSection = (id: string): SettingsGroupId | undefined => BY_ID.get(id)?.group;

/** The sections of one group this platform offers (cached per platform: the dialog asks on every group change). */
const offered = new WeakMap<Platform, ReadonlyMap<SettingsGroupId, readonly SettingsSectionView[]>>();

export function sectionsOf(group: SettingsGroupId, platform: Platform): readonly SettingsSectionView[] {
  let byGroup = offered.get(platform);
  if (byGroup === undefined) {
    const map = new Map<SettingsGroupId, SettingsSectionView[]>();
    for (const section of SETTINGS_SECTIONS) {
      if (!section.available(platform)) continue;
      const list = map.get(section.group) ?? [];
      list.push(section);
      map.set(section.group, list);
    }
    byGroup = map;
    offered.set(platform, byGroup);
  }
  return byGroup.get(group) ?? NONE;
}

const NONE: readonly SettingsSectionView[] = [];

/** Fetches a group's code (never its data): a hovered or focused navigation row. Failures wait for the real open. */
export function prefetchGroup(group: SettingsGroupId, platform: Platform): void {
  for (const section of sectionsOf(group, platform)) {
    section.load().catch(() => undefined);
  }
}

/**
 * The server-backed settings the page edits, as data: sections → rows (each a boolean field of the contract's
 * `Settings`), plus the pure patch helpers the optimistic overlay uses. Theme and zoom are NOT here — they are
 * device-local (src/theme).
 */
import type { Settings, SettingsPatch } from '../../api/contract/index.ts';
import type { CopyKey } from '../../copy/index.ts';

/** The sections of switches (the time zone, `region`, has its own row: ./TimeZoneSection.tsx). */
export type SettingsSectionId = Exclude<keyof SettingsPatch, 'region'>;

/** A boolean field of one section (every server-backed setting is a boolean today). */
export interface SettingField<S extends SettingsSectionId> {
  readonly section: S;
  readonly key: keyof Settings[S] & string;
}

export interface SettingRowSpec<S extends SettingsSectionId> extends SettingField<S> {
  /** Switch: takes effect immediately (most rows). Checkbox: consent-style opt-in (data & privacy). */
  readonly control: 'switch' | 'checkbox';
  readonly labelKey: CopyKey;
  readonly descriptionKey: CopyKey;
}

export interface SettingsSectionSpec<S extends SettingsSectionId> {
  readonly id: S;
  readonly titleKey: CopyKey;
  readonly rows: readonly SettingRowSpec<S>[];
}

/** Any section's field / row / section (distributed, so each keeps its own key union). */
type AnyOf<T extends Record<SettingsSectionId, unknown>> = T[SettingsSectionId];
export type AnySettingField = AnyOf<{ [S in SettingsSectionId]: SettingField<S> }>;
export type AnySettingRow = AnyOf<{ [S in SettingsSectionId]: SettingRowSpec<S> }>;
export type AnySettingsSection = AnyOf<{ [S in SettingsSectionId]: SettingsSectionSpec<S> }>;

const general = {
  id: 'general',
  titleKey: 'settings.general.title',
  rows: [
    {
      section: 'general',
      key: 'sendOnEnter',
      control: 'switch',
      labelKey: 'settings.general.sendOnEnter.label',
      descriptionKey: 'settings.general.sendOnEnter.description',
    },
    {
      section: 'general',
      key: 'showTimestamps',
      control: 'switch',
      labelKey: 'settings.general.showTimestamps.label',
      descriptionKey: 'settings.general.showTimestamps.description',
    },
    {
      section: 'general',
      key: 'compactMessages',
      control: 'switch',
      labelKey: 'settings.general.compactMessages.label',
      descriptionKey: 'settings.general.compactMessages.description',
    },
  ],
} as const satisfies SettingsSectionSpec<'general'>;

const notifications = {
  id: 'notifications',
  titleKey: 'settings.notifications.title',
  rows: [
    {
      section: 'notifications',
      key: 'desktop',
      control: 'switch',
      labelKey: 'settings.notifications.desktop.label',
      descriptionKey: 'settings.notifications.desktop.description',
    },
    {
      section: 'notifications',
      key: 'sound',
      control: 'switch',
      labelKey: 'settings.notifications.sound.label',
      descriptionKey: 'settings.notifications.sound.description',
    },
  ],
} as const satisfies SettingsSectionSpec<'notifications'>;

const dataPrivacy = {
  id: 'dataPrivacy',
  titleKey: 'settings.dataPrivacy.title',
  rows: [
    {
      section: 'dataPrivacy',
      key: 'saveHistory',
      control: 'checkbox',
      labelKey: 'settings.dataPrivacy.saveHistory.label',
      descriptionKey: 'settings.dataPrivacy.saveHistory.description',
    },
    {
      section: 'dataPrivacy',
      key: 'shareUsageData',
      control: 'checkbox',
      labelKey: 'settings.dataPrivacy.shareUsageData.label',
      descriptionKey: 'settings.dataPrivacy.shareUsageData.description',
    },
  ],
} as const satisfies SettingsSectionSpec<'dataPrivacy'>;

/** Literal types are kept (`as const`), so every label/description key is known to take no parameters. */
export const ACCOUNT_SECTIONS = [general, notifications, dataPrivacy] as const satisfies readonly AnySettingsSection[];

export type AccountSettingRow = (typeof ACCOUNT_SECTIONS)[number]['rows'][number];

const SECTION_IDS: readonly SettingsSectionId[] = ['general', 'notifications', 'dataPrivacy'];

/** A section viewed as plain boolean fields (the shape every section has today). */
type FieldMap = Readonly<Record<string, boolean>>;
const fieldsOf = (settings: Settings, section: SettingsSectionId): FieldMap => settings[section];

export function readSetting(settings: Settings, field: AnySettingField): boolean {
  return fieldsOf(settings, field.section)[field.key] === true;
}

/** The PATCH body that sets one field. */
export function patchFor(field: AnySettingField, value: boolean): SettingsPatch {
  return { [field.section]: { [field.key]: value } };
}

/** `settings` with `patch` applied (one unanswered change overlaid on the server's values). */
export function applyPatch(settings: Settings, patch: SettingsPatch): Settings {
  return {
    ...settings,
    general: { ...settings.general, ...patch.general },
    notifications: { ...settings.notifications, ...patch.notifications },
    dataPrivacy: { ...settings.dataPrivacy, ...patch.dataPrivacy },
  };
}

/** The PATCH bodies this page sends (narrows a pending mutation's `variables`, typed unknown by the cache). */
export function isSettingsPatch(value: unknown): value is SettingsPatch {
  if (typeof value !== 'object' || value === null) return false;
  const sections: [string, unknown][] = Object.entries(value);
  return sections.every(
    ([section, fields]) =>
      (SECTION_IDS as readonly string[]).includes(section) &&
      typeof fields === 'object' &&
      fields !== null &&
      Object.values(fields).every((field) => typeof field === 'boolean'),
  );
}

/**
 * What the page shows: the server's settings with every unanswered patch applied on top, oldest first. The
 * newest pending change of a field always wins, whatever the older requests' outcome.
 */
export function withPendingPatches(server: Settings, pending: readonly SettingsPatch[]): Settings {
  return pending.reduce(applyPatch, server);
}

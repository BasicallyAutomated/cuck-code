/** Settings sections contributed by features, as renderable views (FeatureSettingsSections renders them). */
import { lazy, type ComponentType } from 'react';
import type { SettingsGroupId } from '../../api/contract/index.ts';
import type { PlainCopyKey } from '../../copy/index.ts';
import type { Platform } from '../../platform/types.ts';
import type { AccountAccess } from '../shell/account/account-access-types.ts';
import type { FeatureSettingsSection, LazyComponentModule } from './manifest.ts';

export interface SettingsSectionView {
  readonly id: string;
  readonly titleKey: PlainCopyKey;
  /** The section's group (Advanced when its manifest named none). */
  readonly group: SettingsGroupId;
  readonly order: number;
  readonly keywords: readonly PlainCopyKey[];
  readonly available: (platform: Platform) => boolean;
  /** Whether the signed-in person is offered it (FeatureSettingsSection.shown); absent: everyone. */
  readonly shown?: (access: AccountAccess) => boolean;
  /** Fetches the section's code without mounting it (a hovered group's prefetch). */
  readonly load: LazyComponentModule;
  readonly Component: ComponentType;
  /**
   * The component draws its own titled SettingsSection (id `settings-<id>`, with a description): the settings
   * dialog's own Look, Accessibility and About. Others get the frame around their rows.
   */
  readonly selfFramed?: boolean;
}

const always = (): boolean => true;

/** Whether `access` is offered `section` (sections without `shown` are everyone's). */
export const sectionShown = (section: Pick<SettingsSectionView, 'shown'>, access: AccountAccess): boolean =>
  section.shown?.(access) ?? true;

/** A section's element id (its anchor). */
export const settingsSectionElementId = (id: string): string => `settings-${id}`;

/** Lazy components for sections — call it once at module scope, never during render. */
export function settingsSectionViews(sections: readonly FeatureSettingsSection[]): SettingsSectionView[] {
  return sections.map(({ id, titleKey, group, order, keywords, available, shown, load }) => ({
    id,
    titleKey,
    group: group ?? 'advanced',
    order,
    keywords: keywords ?? [],
    available: available ?? always,
    ...(shown === undefined ? {} : { shown }),
    load,
    Component: lazy(() => load().then((module) => ({ default: module.Component }))),
  }));
}

/**
 * One settings group, the only one mounted: its title and summary, then its sections in `order` (each loading its own
 * code and data in its frame), then any plugin's sections for it. On a phone a Back chevron leads to the groups list.
 */
import { lazy, memo, Suspense, useMemo, type RefObject } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { SettingsGroupId } from '../../api/contract/index.ts';
import { FeatureSettingsSections, type SettingsReveal } from '../../app/features/FeatureSettingsSections.tsx';
import { sectionShown } from '../../app/features/settings-sections.ts';
import { useAccountAccess } from '../../app/shell/account/account-access.ts';
import { useServices } from '../../app/services.ts';
import { useCopy } from '../../copy/index.ts';
import { Heading, IconButton, Text } from '@cuckcode/ui';
import { groupById } from './settings-groups.ts';
import { sectionsOf } from './settings-registry.ts';
import { usePluginSettingsEntries } from './use-plugin-settings.ts';
import styles from './settings.module.css';

/** The sections plugins contribute (plugins.runtime), drawn by each plugin in its sandbox: their own lazy chunk. */
const PluginSettingsSections = CAPABILITIES.plugins.runtime
  ? lazy(() =>
      import('../../app/plugins/PluginSettingsSections.tsx').then((module) => ({
        default: module.PluginSettingsSections,
      })),
    )
  : null;

export interface SettingsGroupPageProps {
  readonly group: SettingsGroupId;
  readonly reveal: SettingsReveal | null;
  /** A phone's page: Back to the groups list (absent beside the navigation). */
  readonly onBack?: () => void;
  /** A phone's page: its title takes focus when it opens. */
  readonly title?: RefObject<HTMLHeadingElement | null>;
}

export const SettingsGroupPage = memo(function SettingsGroupPage({
  group,
  reveal,
  onBack,
  title: titleRef,
}: SettingsGroupPageProps) {
  const t = useCopy();
  const { platform } = useServices();
  const spec = groupById(group);
  // The person's access decides the sections only some people see (People for this app's admins, …).
  const access = useAccountAccess();
  const sections = useMemo(
    () => sectionsOf(group, platform).filter((section) => sectionShown(section, access)),
    [group, platform, access],
  );
  // The plugins' frames load their own chunk: only for a group a loaded plugin has a section in.
  const plugins = usePluginSettingsEntries();
  const hasPluginSections = plugins.some((entry) => entry.group === group);
  const titleId = `settings-group-${group}`;
  if (spec === undefined) return null;
  const title = (
    <div className={styles['page-title']}>
      {/* The group is the dialog's page: its title is the heading its sections (h3) sit under. */}
      <Heading level={2} size="xl" id={titleId} {...(titleRef === undefined ? {} : { tabIndex: -1, ref: titleRef })}>
        {t(spec.titleKey)}
      </Heading>
      <Text as="span" size="sm" tone="muted">
        {t(spec.summaryKey)}
      </Text>
    </div>
  );
  return (
    <section className={onBack === undefined ? styles['pane-body'] : styles['page']} aria-labelledby={titleId}>
      {onBack === undefined ? (
        <div className={styles['pane-header']}>{title}</div>
      ) : (
        <div className={styles['page-header']}>
          <IconButton icon="chevronLeft" label={t('settings.nav.back')} onClick={onBack} />
          {title}
        </div>
      )}
      <FeatureSettingsSections sections={sections} reveal={reveal} />
      {PluginSettingsSections === null || !hasPluginSections ? null : (
        <Suspense fallback={null}>
          <PluginSettingsSections group={group} />
        </Suspense>
      )}
    </section>
  );
});
